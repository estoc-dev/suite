import { encodeBundle } from "@estoc/bundle";
import type { ChannelService } from "@estoc/channel";
import { decodeMailboxPublicKey } from "@estoc/mailbox";
import { isLink, type Link, readObject } from "@estoc/object";
import { sendableBlobs } from "@estoc/store";
import type { Reading, Tasks } from "@estoc/task";
import { hex } from "@scure/base";
import { answer, bundleAnswer } from "./answer.ts";
import { readBody } from "./http.ts";
import { servicesOf } from "./locations.ts";
import type { Mailboxes, OpenMailbox } from "./mailboxes.ts";
import type { Notary } from "./notary.ts";
import { Pickups } from "./pickups.ts";
import { type MailboxOfferData, type MailboxTerms, mailboxOfferSchema, serviceSchema } from "./schemas.ts";
import { ServiceOrigin } from "./service-origin.ts";
import { SignCurrentServiceTask } from "./sign-current-service-task.ts";

const PUBLIC_KEY_LENGTH = 32;

export interface CarrierOptions {
  /** why: set here rather than read from a request, whose host is the requester's to choose. */
  readonly origin: string;
  readonly tasks: Tasks;
  readonly mailboxes: Mailboxes;
  readonly terms: MailboxTerms;
}

class Carrier {
  readonly #notary: Notary;
  readonly #tasks: Tasks;
  readonly #mailboxes: Mailboxes;
  readonly #pickups: Pickups;

  constructor(notary: Notary, { origin, tasks, mailboxes }: Pick<CarrierOptions, "origin" | "tasks" | "mailboxes">) {
    this.#notary = notary;
    this.#tasks = tasks;
    this.#mailboxes = mailboxes;
    this.#pickups = new Pickups(origin, mailboxes, async () => (await tasks.reading()).at);
  }

  get identifier(): Link<unknown> {
    return this.#notary.identifier;
  }

  /** why: it answers any origin, since no request carries credentials. */
  async fetch(request: Request): Promise<Response> {
    // why: a browser sends a post to another origin only after a preflight that is answered ok, so a 404 to the
    // preflight would keep from its page that no mailbox is there.
    if (request.method === "OPTIONS") {
      return answer(204, null, {
        "access-control-allow-methods": "GET, POST",
        "access-control-allow-headers": "content-type",
      });
    }
    const { pathname } = new URL(request.url);
    const name = pathname.slice(1);
    const mailbox = await this.#mailboxes.mailboxWithKey(name);
    if (mailbox !== undefined) return answerTo(request, "POST", () => this.#receive(request, mailbox));
    const reading = await this.#tasks.reading();
    const listings: { readonly link: Link<unknown>; readonly offers: readonly Link<unknown>[] }[] = [];
    for (const { link, object } of await servicesOf(this.#notary.identifier, reading)) {
      const { offers } = (await readObject(reading, object, serviceSchema)).data;
      listings.push({ link, offers: offers.map((offer) => offer.link) });
    }
    const [latest, ...earlier] = listings;
    if (latest === undefined) throw new Error("the store holds no Service of the carrier's");
    if (pathname === "/") return answerTo(request, "GET", () => answerWithClosure(latest.link, reading));
    if (!isLink(name)) return answer(404);
    if (latest.offers.some((offer) => offer === name)) {
      const { data } = await readObject(reading, name, mailboxOfferSchema);
      return answerTo(request, "POST", () => this.#open(request, data));
    }
    if (earlier.some(({ offers }) => offers.some((offer) => offer === name))) return answer(410);
    return answer(404);
  }

  /**
   * why: it serves a page of any origin, as `fetch` answers one: what has it hand ciphertexts over on a
   * channel is the proof of the mailbox's key.
   */
  async channelServiceAt(pathname: string): Promise<ChannelService | undefined> {
    const mailbox = await this.#mailboxes.mailboxWithKey(pathname.slice(1));
    return mailbox === undefined ? undefined : this.#pickups.serviceOf(mailbox);
  }

  /**
   * why: whoever opens a mailbox is not asked to prove that they hold its key, as opening one for the key
   * of another gives them nothing to pick up there.
   */
  async #open(request: Request, { identity: _, ...terms }: MailboxOfferData): Promise<Response> {
    const key = await readBody(request.body, PUBLIC_KEY_LENGTH);
    if (key === undefined || !(await isMailboxPublicKey(key)))
      return answer(400, `a mailbox is opened by an X25519 public key of ${PUBLIC_KEY_LENGTH} bytes`);
    await this.#mailboxes.open({ hexKey: hex.encode(key), terms });
    return answer(204);
  }

  async #receive(request: Request, { hexKey, terms }: OpenMailbox): Promise<Response> {
    const ciphertext = await readBody(request.body, terms.messageLimitBytes);
    if (ciphertext === undefined)
      return answer(413, `a message to this mailbox holds at most ${terms.messageLimitBytes} bytes`);
    const { at } = await this.#tasks.reading();
    const waits = await this.#mailboxes.put(hexKey, ciphertext, {
      at,
      since: at - terms.retentionMilliseconds,
      quotaBytes: terms.quotaBytes,
    });
    if (!waits) return answer(429, `this mailbox holds at most ${terms.quotaBytes} bytes that wait`);
    this.#pickups.tellOfArrivalAt(hexKey);
    return answer(204);
  }
}

export type { Carrier };

const isMailboxPublicKey = (bytes: Uint8Array): Promise<boolean> =>
  decodeMailboxPublicKey(bytes).then(
    () => true,
    () => false,
  );

async function answerWithClosure(link: Link<unknown>, reading: Reading): Promise<Response> {
  const { blobs } = await reading.closure(link);
  return bundleAnswer(encodeBundle(link, sendableBlobs(blobs.values())));
}

async function answerTo(request: Request, method: string, handle: () => Promise<Response>): Promise<Response> {
  if (request.method !== method) return answer(405, null, { allow: method });
  return handle();
}

export async function loadCarrier({ origin, terms, tasks, mailboxes }: CarrierOptions): Promise<Carrier> {
  const notary = await tasks.run(new SignCurrentServiceTask(new ServiceOrigin(origin), terms));
  return new Carrier(notary, { origin, tasks, mailboxes });
}
