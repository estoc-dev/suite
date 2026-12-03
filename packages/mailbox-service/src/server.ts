import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import { identityKit, type Signature } from "@estoc/identity";
import type { Keyring } from "@estoc/keyring";
import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  readObject,
  readObjectNaming,
  schemaOf,
} from "@estoc/object";
import { ReceiveIdentityVersionTask } from "@estoc/people";
import { sendableBlobs, type Tasks } from "@estoc/store";
import type { Accounts } from "./accounts.ts";
import { AcknowledgeAccountTask } from "./acknowledge-account-task.ts";
import { AcknowledgeMailboxTask } from "./acknowledge-mailbox-task.ts";
import { answer, bundleAnswer, reasonOf } from "./answer.ts";
import { PICKUP, readBody } from "./http.ts";
import { servicesOf } from "./locations.ts";
import type { Mailboxes, OpenMailbox } from "./mailboxes.ts";
import type { Notary } from "./notary.ts";
import { ReceivedRequest } from "./received-request.ts";
import {
  accountOfferSchema,
  arrivalNoticeSchema,
  ID,
  MAILBOX_ID,
  type MailboxOfferData,
  type MailboxTerms,
  mailboxOfferSchema,
  pickupAnswerSchema,
  pickupRequestSchema,
  receiptSchema,
  serviceSchema,
} from "./schemas.ts";
import { SignCurrentServiceTask } from "./sign-current-service-task.ts";
import type { Socket } from "./socket.ts";

// why: anyone can post to a service, and a request is a few small blobs: a signature, its signed
// identity, and what it signs.
const REQUEST_LIMIT = 64 * 1024;

// why: a socket has no status, so a refusal closes it with the status that the same refusal has
// over HTTP, and 4000 more, where the codes that an application gives begin.
const closeCodeOf = (status: number) => 4000 + status;
const FAILURE_CODE = 1011;

// why: a close frame holds 123 bytes of reason at most.
function closeReasonOf(reason: string): string {
  let fittingReason = reason;
  while (new TextEncoder().encode(fittingReason).length > 123) fittingReason = fittingReason.slice(0, -1);
  return fittingReason;
}

const arrivalNotice = encodeObject(arrivalNoticeSchema, {});
const ARRIVAL_NOTICE = encodeBundle(arrivalNotice.link, [arrivalNotice.bytes]);

type OpenPickup = { readonly sendId: string; notify(): void };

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
  readonly #openPickups = new Set<OpenPickup>();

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

  /**
   * why: it answers any origin, since what it grants it grants to a signature in the request, and
   * nothing that a browser adds to a request counts.
   */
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
      if (mailbox === undefined) return answer(404);
      if (id === mailbox.pickupId) return answer(426, null, { upgrade: "websocket" });
      return answerTo(request, "POST", () => this.#receive(request, mailbox));
    }
    if (!ID.test(id)) return answer(404);
    if (latest.offers.some((offer) => offer === id))
      return answerTo(request, "POST", () => this.#acceptOffer(request, id));
    if (earlier.some(({ offers }) => offers.some((offer) => offer === id))) return answer(410);
    return answer(404);
  }

  /**
   * why: a `Response` holds no socket, so whoever serves the service asks here what an upgrade is
   * answered with: a refusal, or what takes the socket once it is open.
   */
  async connect(request: Request): Promise<Response | ((socket: Socket) => Promise<void>)> {
    const id = new URL(request.url).pathname.slice(1);
    const mailbox = MAILBOX_ID.test(id) ? await this.#mailboxes.mailboxNamed(id) : undefined;
    if (mailbox === undefined || id !== mailbox.pickupId) return answer(404);
    return (socket) => this.#servePickup(socket, mailbox);
  }

  async #acceptOffer(request: Request, id: string): Promise<Response> {
    const offer = id as Link<EncodedObject>;
    const reading = await this.#tasks.reading();
    const bytes = await reading.get(offer);
    if (bytes === undefined) throw new Error(`the store does not hold ${offer}`);
    if (schemaOf(bytes) === accountOfferSchema.link) return this.#openAccount(request, offer);
    return this.#openMailbox(request, await readObject(reading, offer, mailboxOfferSchema));
  }

  /**
   * why: the identity version that the signature carries is received in a task of its own, and the
   * service holds it whatever it answers: its root signed it, which does not depend on the request.
   */
  async #receiveSigned(file: Uint8Array): Promise<ReceivedRequest | Response> {
    let bundle: Bundle;
    let signature: Signature;
    try {
      bundle = decodeBundle(file);
      signature = await identityKit.signatures.read(bundle.link, bundle);
    } catch (error) {
      return answer(400, reasonOf(error));
    }
    const { signedIdentity } = signature;
    await this.#tasks.run(new ReceiveIdentityVersionTask(signedIdentity));
    return new ReceivedRequest({ signature, bundle });
  }

  async #receivePosted(request: Request): Promise<ReceivedRequest | Response> {
    const file = await readBody(request.body, REQUEST_LIMIT);
    if (file === undefined) return answer(413, `a request holds at most ${REQUEST_LIMIT} bytes`);
    return this.#receiveSigned(file);
  }

  async #openAccount(request: Request, offer: Link<EncodedObject>): Promise<Response> {
    const received = await this.#receivePosted(request);
    if (received instanceof Response) return received;
    const acknowledged = await this.#tasks.run(new AcknowledgeAccountTask(this.#notary, received, offer));
    if (acknowledged instanceof Response) return acknowledged;
    const { identifier, acknowledgement } = acknowledged;
    const isNew = await this.#accounts.add(identifier, acknowledgement);
    return this.#answerWith(acknowledgement, isNew ? 201 : 200);
  }

  async #openMailbox(request: Request, offer: EncodedObject<MailboxOfferData>): Promise<Response> {
    const received = await this.#receivePosted(request);
    if (received instanceof Response) return received;
    const acknowledged = await this.#tasks.run(
      new AcknowledgeMailboxTask(this.#notary, this.#accounts, this.#mailboxes, received, offer),
    );
    if (acknowledged instanceof Response) return acknowledged;
    const { mailbox, isOpen } = acknowledged;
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
    for (const pickup of this.#openPickups) if (pickup.sendId === sendId) pickup.notify();
    return answer(204);
  }

  /**
   * - why: the messages of a socket are done one at a time, in the order they came, so an answer is
   *   of what waits once each receipt that came before its request is done.
   * - why: a message that came in is done though the socket closed since, so what a receipt names
   *   waits no more when whoever sent it closes right after.
   * - why: a notice goes to any socket open here, whatever came in on it: it says only that a
   *   ciphertext came in, and what waits is given to a signed request alone.
   */
  #servePickup(socket: Socket, mailbox: OpenMailbox): Promise<void> {
    let isOpen = true;
    let turn = Promise.resolve();
    const close = (code: number, reason: string) => {
      if (!isOpen) return;
      isOpen = false;
      socket.close(code, reason);
    };
    const pickup: OpenPickup = {
      sendId: mailbox.sendId,
      notify: () => {
        if (isOpen) socket.send(ARRIVAL_NOTICE);
      },
    };
    this.#openPickups.add(pickup);
    return new Promise((resolve) =>
      socket.receive(
        (message) => {
          turn = turn.then(async () => {
            try {
              const pickupAnswer = await this.#answerPickupMessage(message, mailbox);
              if (pickupAnswer instanceof Response)
                close(closeCodeOf(pickupAnswer.status), closeReasonOf(await pickupAnswer.text()));
              else if (pickupAnswer !== undefined && isOpen) socket.send(pickupAnswer);
            } catch (error) {
              console.error(error);
              close(FAILURE_CODE, "");
            }
          });
        },
        () => {
          isOpen = false;
          this.#openPickups.delete(pickup);
          resolve(turn);
        },
      ),
    );
  }

  async #answerPickupMessage(
    message: Uint8Array,
    mailbox: OpenMailbox,
  ): Promise<Uint8Array<ArrayBuffer> | Response | undefined> {
    if (message.length > REQUEST_LIMIT) return answer(413, `a request holds at most ${REQUEST_LIMIT} bytes`);
    const received = await this.#receiveSigned(message);
    if (received instanceof Response) return received;
    const reading = await this.#tasks.reading();
    const signedRequest = await received.signedRequestHonoredIn(reading);
    if (signedRequest instanceof Response) return signedRequest;
    const { signature, bundle } = signedRequest;
    let pickupMessage: PickupMessage;
    try {
      pickupMessage = await pickupMessageAt(signature.object, bundle);
    } catch (error) {
      return answer(400, reasonOf(error));
    }
    if (pickupMessage.mailbox !== mailbox.request)
      return answer(400, `the request names the mailbox ${pickupMessage.mailbox}, not this one`);
    if (signature.signedIdentity.identity.identifier !== mailbox.identifier)
      return answer(403, "the request is signed for another identifier than the mailbox's account");
    if (pickupMessage.receipt !== undefined) {
      await this.#mailboxes.drop(mailbox.sendId, [pickupMessage.receipt]);
      return undefined;
    }
    const ciphertexts = await batchOf(
      this.#mailboxes.queue(mailbox.sendId, reading.at - mailbox.terms.retentionMilliseconds),
    );
    const pickupAnswer = encodeObject(pickupAnswerSchema, {
      ciphertexts: ciphertexts.map((bytes) => new LinkValue<Uint8Array>(linkOf(bytes))),
    });
    return encodeBundle(pickupAnswer.link, [pickupAnswer.bytes, ...ciphertexts]);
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

type PickupMessage = { readonly mailbox: Link<unknown>; readonly receipt: Link<Uint8Array> | undefined };

async function pickupMessageAt(link: Link<unknown>, bundle: Bundle): Promise<PickupMessage> {
  const receipt = await readObjectNaming(bundle, link, receiptSchema);
  if (receipt !== undefined) return { mailbox: receipt.data.mailbox.link, receipt: receipt.data.ciphertext.link };
  const request = await readObject(bundle, link, pickupRequestSchema);
  return { mailbox: request.data.mailbox.link, receipt: undefined };
}

async function batchOf(queue: AsyncIterable<Uint8Array>): Promise<Uint8Array[]> {
  const batch: Uint8Array[] = [];
  let bytes = 0;
  for await (const ciphertext of queue) {
    if (batch.length === PICKUP.count || (batch.length > 0 && bytes + ciphertext.length > PICKUP.bytes)) break;
    batch.push(ciphertext);
    bytes += ciphertext.length;
  }
  return batch;
}

function answerTo(request: Request, method: string, handle: () => Promise<Response>): Promise<Response> | Response {
  // why: a browser asks before it posts a bundle, or a ciphertext, to another origin.
  if (request.method === "OPTIONS") {
    return answer(204, null, {
      "access-control-allow-methods": method,
      "access-control-allow-headers": "content-type",
    });
  }
  if (request.method !== method) return answer(405, null, { allow: method });
  return handle();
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
