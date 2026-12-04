import { encodeBundle } from "@estoc/bundle";
import type { ChannelService } from "@estoc/channel";
import type { Keyring } from "@estoc/keyring";
import { type EncodedObject, type Link, readObject, schemaOf } from "@estoc/object";
import { sendableBlobs, type Tasks } from "@estoc/store";
import type { Accounts } from "./accounts.ts";
import { AcknowledgeAccountTask } from "./acknowledge-account-task.ts";
import { AcknowledgeMailboxTask } from "./acknowledge-mailbox-task.ts";
import { answer, bundleAnswer, Refusal } from "./answer.ts";
import { ArrivalCallers } from "./arrival-callers.ts";
import { readBody } from "./http.ts";
import { servicesOf } from "./locations.ts";
import type { Mailboxes, OpenMailbox } from "./mailboxes.ts";
import type { Notary } from "./notary.ts";
import { ARRIVALS_SUFFIX } from "./pickup-calls.ts";
import { pickupServiceOf } from "./pickup-service.ts";
import { type ReceivedRequest, receiveSignedRequest } from "./received-request.ts";
import {
  accountOfferSchema,
  ID,
  MAILBOX_ID,
  type MailboxOfferData,
  type MailboxTerms,
  mailboxOfferSchema,
  serviceSchema,
} from "./schemas.ts";
import { SignCurrentServiceTask } from "./sign-current-service-task.ts";

// why: anyone can post to a service, and a request is a few small blobs: a signature, its signed
// identity, and what it signs.
const REQUEST_LIMIT = 64 * 1024;

export interface ServiceOptions {
  /** why: set here rather than read from a request, whose host is the requester's to choose. */
  readonly origin: string;
  readonly tasks: Tasks;
  readonly accounts: Accounts;
  readonly mailboxes: Mailboxes;
  readonly terms: MailboxTerms;
}

class MailboxService {
  readonly #notary: Notary;
  readonly #tasks: Tasks;
  readonly #accounts: Accounts;
  readonly #mailboxes: Mailboxes;
  readonly #arrivalCallers = new ArrivalCallers();

  constructor(
    notary: Notary,
    { tasks, accounts, mailboxes }: Pick<ServiceOptions, "tasks" | "accounts" | "mailboxes">,
  ) {
    this.#notary = notary;
    this.#tasks = tasks;
    this.#accounts = accounts;
    this.#mailboxes = mailboxes;
  }

  get identifier(): Link<unknown> {
    return this.#notary.identifier;
  }

  /** why: it answers any origin, since no request carries credentials. */
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const reading = await this.#tasks.reading();
    const listings: { readonly link: Link<unknown>; readonly offers: readonly Link<unknown>[] }[] = [];
    for (const { link, object } of await servicesOf(this.#notary.identifier, reading)) {
      const { offers } = (await readObject(reading, object, serviceSchema)).data;
      listings.push({ link, offers: offers.map((offer) => offer.link) });
    }
    const [latest, ...earlier] = listings;
    if (latest === undefined) throw new Error("the store holds no Service of the service's");
    if (pathname === "/") return answerTo(request, "GET", () => this.#answerWith(latest.link, 200));
    const id = pathname.slice(1);
    if (MAILBOX_ID.test(id)) {
      const mailbox = await this.#mailboxes.mailboxNamed(id);
      if (mailbox?.sendId !== id) return answer(404);
      return answerTo(request, "POST", () => this.#receive(request, mailbox));
    }
    if (!ID.test(id)) return answer(404);
    if (latest.offers.some((offer) => offer === id))
      return answerTo(request, "POST", () => this.#acceptOffer(request, id));
    if (earlier.some(({ offers }) => offers.some((offer) => offer === id))) return answer(410);
    return answer(404);
  }

  /**
   * why: it serves a page of any origin, as `fetch` answers one: what lets a pickup or a receipt in is
   * its signature, and the channel of arrivals takes no call.
   */
  async channelServiceAt(pathname: string): Promise<ChannelService | undefined> {
    const path = pathname.slice(1);
    const isForArrivals = path.endsWith(ARRIVALS_SUFFIX);
    const id = isForArrivals ? path.slice(0, -ARRIVALS_SUFFIX.length) : path;
    const mailbox = await this.#mailboxes.mailboxNamed(id);
    if (mailbox?.pickupId !== id) return undefined;
    return isForArrivals
      ? this.#arrivalCallers.serviceAt(mailbox.sendId)
      : pickupServiceOf(mailbox, this.#tasks, this.#mailboxes);
  }

  async #acceptOffer(request: Request, id: string): Promise<Response> {
    const offer = id as Link<EncodedObject>;
    const reading = await this.#tasks.reading();
    const bytes = await reading.get(offer);
    if (bytes === undefined) throw new Error(`the store does not hold ${offer}`);
    if (schemaOf(bytes) === accountOfferSchema.link) return this.#openAccount(request, offer);
    return this.#openMailbox(request, await readObject(reading, offer, mailboxOfferSchema));
  }

  async #receiveSigned(request: Request): Promise<ReceivedRequest> {
    const file = await readBody(request.body, REQUEST_LIMIT);
    if (file === undefined) throw new Refusal(413, `a request holds at most ${REQUEST_LIMIT} bytes`);
    return receiveSignedRequest(file, this.#tasks);
  }

  async #openAccount(request: Request, offer: Link<EncodedObject>): Promise<Response> {
    const received = await this.#receiveSigned(request);
    const { identifier, acknowledgement } = await this.#tasks.run(
      new AcknowledgeAccountTask(this.#notary, received, offer),
    );
    const isNew = await this.#accounts.add(identifier, acknowledgement);
    return this.#answerWith(acknowledgement, isNew ? 201 : 200);
  }

  async #openMailbox(request: Request, offer: EncodedObject<MailboxOfferData>): Promise<Response> {
    const received = await this.#receiveSigned(request);
    const { mailbox, isOpen } = await this.#tasks.run(
      new AcknowledgeMailboxTask(this.#notary, this.#accounts, this.#mailboxes, received, offer),
    );
    // why: requests of one mailbox at once can each sign an acknowledgement, and each is
    // answered with the one that opened it.
    const keptMailbox = isOpen ? mailbox : await this.#mailboxes.open(mailbox);
    if (!isOpen && keptMailbox.acknowledgement === mailbox.acknowledgement)
      return this.#answerWith(keptMailbox.acknowledgement, 201);
    // why: the mailboxes are no part of a snapshot: the acknowledgement of one they hold may have been
    // written since the task above began, so it is read in a task that begins after they gave it.
    const renewed = await this.#tasks.run(this.#notary.renewSignatureTask(keptMailbox.acknowledgement));
    return this.#answerWith(renewed, 200);
  }

  async #receive(request: Request, { sendId, terms }: OpenMailbox): Promise<Response> {
    const ciphertext = await readBody(request.body, terms.messageLimitBytes);
    if (ciphertext === undefined)
      return answer(413, `a message to this mailbox holds at most ${terms.messageLimitBytes} bytes`);
    const { at } = await this.#tasks.reading();
    const waits = await this.#mailboxes.put(sendId, ciphertext, {
      at,
      since: at - terms.retentionMilliseconds,
      quotaBytes: terms.quotaBytes,
    });
    if (!waits) return answer(429, `this mailbox holds at most ${terms.quotaBytes} bytes that wait`);
    this.#arrivalCallers.tellOfArrivalAt(sendId);
    return answer(204);
  }

  /**
   * why: an acknowledgement is written by the task before, so its closure is read by a reading that
   * begins after.
   */
  async #answerWith(link: Link<unknown>, status: number): Promise<Response> {
    const blobs = (await (await this.#tasks.reading()).closure(link)).values();
    return bundleAnswer(status, encodeBundle(link, sendableBlobs(blobs)));
  }
}

export type { MailboxService };

async function answerTo(request: Request, method: string, handle: () => Promise<Response>): Promise<Response> {
  // why: a browser asks before it posts a bundle, or a ciphertext, to another origin.
  if (request.method === "OPTIONS") {
    return answer(204, null, {
      "access-control-allow-methods": method,
      "access-control-allow-headers": "content-type",
    });
  }
  if (request.method !== method) return answer(405, null, { allow: method });
  try {
    return await handle();
  } catch (error) {
    if (error instanceof Refusal) return answer(error.status, error.message);
    throw error;
  }
}

export async function loadMailboxService(
  keyring: Pick<Keyring, "signerFor">,
  { origin, terms, tasks, accounts, mailboxes }: ServiceOptions,
): Promise<MailboxService> {
  if (new URL(origin).origin !== origin)
    throw new Error(`${origin} is not an origin, which is a scheme, a host and a port alone`);
  const notary = await tasks.run(new SignCurrentServiceTask(keyring, origin, terms));
  return new MailboxService(notary, { tasks, accounts, mailboxes });
}
