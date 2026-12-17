import { encodeBundle } from "@estoc/bundle";
import type { ChannelService } from "@estoc/channel";
import { decodeMailboxPublicKey } from "@estoc/mailbox";
import { blobsOf, type DataObject, encodeObject } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import { hex } from "@scure/base";
import { answer, bundleAnswer } from "./answer.ts";
import { CarrierOrigin } from "./carrier-origin.ts";
import { readBody } from "./http.ts";
import type { Mailboxes, OpenMailbox } from "./mailboxes.ts";
import { Pickups } from "./pickups.ts";
import { type MailboxOfferData, type MailboxTerms, mailboxOfferSchema } from "./schemas.ts";

const PUBLIC_KEY_LENGTH = 32;

export interface CarrierOptions {
  /** why: set here rather than read from a request, whose host is the requester's to choose. */
  readonly origin: string;
  readonly terms: MailboxTerms;
  readonly mailboxes: Mailboxes;
  readonly now: () => UnixMilliseconds;
}

export class Carrier {
  readonly #offer: DataObject<MailboxOfferData>;
  readonly #terms: MailboxTerms;
  readonly #mailboxes: Mailboxes;
  readonly #now: () => UnixMilliseconds;
  readonly #pickups: Pickups;

  constructor({ origin, terms, mailboxes, now }: CarrierOptions) {
    this.#offer = encodeObject(mailboxOfferSchema, { origin: new CarrierOrigin(origin).toString(), ...terms });
    this.#terms = terms;
    this.#mailboxes = mailboxes;
    this.#now = now;
    this.#pickups = new Pickups(origin, mailboxes, now);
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
    if (pathname === "/") return answerTo(request, "GET", async () => answerWithObject(this.#offer));
    if (name === this.#offer.link) return answerTo(request, "POST", () => this.#open(request));
    const mailbox = await this.#mailboxes.mailboxWithKey(name);
    return mailbox === undefined ? answer(404) : answerTo(request, "POST", () => this.#receive(request, mailbox));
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
  async #open(request: Request): Promise<Response> {
    const key = await readBody(request.body, PUBLIC_KEY_LENGTH);
    if (key === undefined || !(await isMailboxPublicKey(key)))
      return answer(400, `a mailbox is opened by an X25519 public key of ${PUBLIC_KEY_LENGTH} bytes`);
    await this.#mailboxes.open({ hexKey: hex.encode(key), terms: this.#terms });
    return answer(204);
  }

  async #receive(request: Request, { hexKey, terms }: OpenMailbox): Promise<Response> {
    const ciphertext = await readBody(request.body, terms.messageLimitBytes);
    if (ciphertext === undefined)
      return answer(413, `a message to this mailbox holds at most ${terms.messageLimitBytes} bytes`);
    const at = this.#now();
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

const isMailboxPublicKey = (bytes: Uint8Array): Promise<boolean> =>
  decodeMailboxPublicKey(bytes).then(
    () => true,
    () => false,
  );

const answerWithObject = (object: DataObject): Response => bundleAnswer(encodeBundle(object.link, blobsOf(object)));

async function answerTo(request: Request, method: string, handle: () => Promise<Response>): Promise<Response> {
  if (request.method !== method) return answer(405, null, { allow: method });
  return handle();
}
