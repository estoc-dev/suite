import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import { identityKit, type Signature } from "@estoc/identity";
import type { Keyring } from "@estoc/keyring";
import {
  blobsOf,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  readObject,
  type Schema,
  schemaOf,
  type ValueMap,
} from "@estoc/object";
import { peopleIn, receiveIdentityVersion } from "@estoc/people";
import { type Reading, sendableBlobs, type Task, type TaskOutcome, type Tasks } from "@estoc/store";
import { hex } from "@scure/base";
import type { Accounts } from "./accounts.ts";
import { acknowledgementOfAcceptance } from "./acknowledgements.ts";
import { BUNDLE_TYPE, PICKUP, readBody } from "./http.ts";
import { servicesOf } from "./locations.ts";
import type { Mailboxes, OpenMailbox } from "./mailboxes.ts";
import { loadNotary, type Notary } from "./notary.ts";
import {
  accountOfferSchema,
  acknowledgementSchema,
  formOf,
  ID,
  MAILBOX_ID,
  type MailboxOfferData,
  type MailboxTerms,
  mailboxAcknowledgementSchema,
  mailboxOfferSchema,
  mailboxRequestSchema,
  pickupAnswerSchema,
  pickupRequestSchema,
  type ServiceData,
  serviceSchema,
} from "./schemas.ts";

// why: anyone can post to a service, and a request is a few small blobs: a signature, its signed
// identity, and what it signs.
const REQUEST_LIMIT = 64 * 1024;
// why: a pickup request also lists, as receipts, what the receiver is done with of the answer
// before: PICKUP.count ciphertexts at most, each by a link of under 128 bytes.
const PICKUP_LIMIT = REQUEST_LIMIT + PICKUP.count * 128;

export interface ServiceOptions {
  /** why: set here rather than read from a request, whose host is the requester's to choose. */
  readonly origin: string;
  readonly tasks: Tasks;
  readonly accounts: Accounts;
  readonly mailboxes: Mailboxes;
  readonly terms: MailboxTerms;
}

type SignedRequest = {
  readonly signature: Signature;
  readonly bundle: Bundle;
};

class ReceivedRequest {
  readonly #signedRequest: SignedRequest;

  constructor(signedRequest: SignedRequest) {
    this.#signedRequest = signedRequest;
  }

  /**
   * why: whether the signature is honored is asked of a reading and not answered where the request
   * is received. A reading that begins once the whole body has come in, however long the sender took
   * to send it, holds the identity version that the signature carries, and the answer is not taken
   * from an account or an earlier acknowledgement. So an agent its root removed is refused even when
   * they have an account, and even for a request that was acknowledged before.
   */
  async signedRequestHonoredIn(reading: Reading): Promise<SignedRequest | Response> {
    const { key, signedIdentity } = this.#signedRequest.signature;
    if (await peopleIn(reading).honors(this.#signedRequest.signature)) return this.#signedRequest;
    return answer(
      403,
      `the signature by ${key.link} is not honored by the identity versions of ${signedIdentity.identity.identifier}`,
    );
  }

  async signedObjectHonoredIn<F extends ValueMap>(
    reading: Reading,
    schema: Schema<F>,
  ): Promise<(SignedRequest & { readonly object: EncodedObject<F> }) | Response> {
    const signedRequest = await this.signedRequestHonoredIn(reading);
    if (signedRequest instanceof Response) return signedRequest;
    try {
      const object = await readObject(signedRequest.bundle, signedRequest.signature.object, schema);
      return { ...signedRequest, object };
    } catch (error) {
      return answer(400, reasonOf(error));
    }
  }
}

class MailboxService {
  readonly #notary: Notary;
  readonly #tasks: Tasks;
  readonly #accounts: Accounts;
  readonly #mailboxes: Mailboxes;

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
      if (mailbox === undefined) return answer(404);
      return answerTo(request, "POST", () =>
        id === mailbox.sendId ? this.#receive(request, mailbox) : this.#pickUp(request, mailbox),
      );
    }
    if (!ID.test(id)) return answer(404);
    if (latest.offers.some((offer) => offer === id))
      return answerTo(request, "POST", () => this.#acceptOffer(request, id));
    if (earlier.some(({ offers }) => offers.some((offer) => offer === id))) return answer(410);
    return answer(404);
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
  async #receiveSigned(request: Request, limit: number): Promise<ReceivedRequest | Response> {
    const file = await readBody(request.body, limit);
    if (file === undefined) return answer(413, `a request holds at most ${limit} bytes`);
    let bundle: Bundle;
    let signature: Signature;
    try {
      bundle = decodeBundle(file);
      signature = await identityKit.signatures.read(bundle.link, bundle);
    } catch (error) {
      return answer(400, reasonOf(error));
    }
    const { signedIdentity } = signature;
    await this.#tasks.run(receiveIdentityVersion, signedIdentity);
    return new ReceivedRequest({ signature, bundle });
  }

  readonly #acknowledgeAccount: Task<
    { readonly received: ReceivedRequest; readonly offer: Link<EncodedObject> },
    Response | { readonly identifier: Link<unknown>; readonly acknowledgement: Link<unknown> }
  > = async ({ received, offer }, reading) => {
    const signedRequest = await received.signedRequestHonoredIn(reading);
    if (signedRequest instanceof Response) return { output: signedRequest };
    const { signature: acceptance, bundle } = signedRequest;
    if (acceptance.object !== offer)
      return { output: answer(400, `the acceptance signs ${acceptance.object}, not the offer`) };
    const { identifier } = acceptance.signedIdentity.identity;
    if (identifier === this.#notary.identifier) return { output: answer(400, "a service opens no account for itself") };
    const heldAcknowledgement = await acknowledgementOfAcceptance(acceptance.link, reading);
    if (heldAcknowledgement !== undefined) {
      const { output: acknowledgement, batch } = await this.#notary.renew(heldAcknowledgement, reading);
      return { output: { identifier, acknowledgement }, batch };
    }
    const object = encodeObject(acknowledgementSchema, { acceptance: new LinkValue(acceptance.link), at: reading.at });
    const { output: acknowledgement, batch } = await this.#notary.sign({ object, blobs: [...bundle.blobs()] }, reading);
    return { output: { identifier, acknowledgement: acknowledgement.link }, batch };
  };

  async #openAccount(request: Request, offer: Link<EncodedObject>): Promise<Response> {
    const received = await this.#receiveSigned(request, REQUEST_LIMIT);
    if (received instanceof Response) return received;
    const acknowledged = await this.#tasks.run(this.#acknowledgeAccount, { received, offer });
    if (acknowledged instanceof Response) return acknowledged;
    const { identifier, acknowledgement } = acknowledged;
    const isNew = await this.#accounts.add(identifier, acknowledgement);
    return this.#answerWith(acknowledgement, isNew ? 201 : 200);
  }

  readonly #acknowledgeMailbox: Task<
    { readonly received: ReceivedRequest; readonly offer: EncodedObject<MailboxOfferData> },
    Response | { readonly mailbox: OpenMailbox; readonly isOpen: boolean }
  > = async ({ received, offer }, reading) => {
    const signedRequest = await received.signedObjectHonoredIn(reading, mailboxRequestSchema);
    if (signedRequest instanceof Response) return { output: signedRequest };
    const { signature, object, bundle } = signedRequest;
    if (object.data.offer.link !== offer.link)
      return { output: answer(400, `the request asks for ${object.data.offer.link}, not the offer`) };
    const { identifier } = signature.signedIdentity.identity;
    if (!(await this.#accounts.has(identifier))) return { output: answer(403, `${identifier} has no account here`) };
    const openMailbox = await this.#mailboxes.mailboxOpenedBy(signature.link);
    if (openMailbox !== undefined) return { output: { mailbox: openMailbox, isOpen: true } };
    const [sendId, pickupId] = [newId(), newId()];
    const { output: acknowledgement, batch } = await this.#notary.sign(
      {
        object: encodeObject(mailboxAcknowledgementSchema, {
          request: new LinkValue(signature.link),
          at: reading.at,
          sendId: hex.decode(sendId),
          pickupId: hex.decode(pickupId),
        }),
        blobs: [...mailboxRequestSchema.blobs, ...bundle.blobs()],
      },
      reading,
    );
    const { identity: _, ...terms } = offer.data;
    const mailbox = {
      request: signature.link,
      acknowledgement: acknowledgement.link,
      identifier,
      sendId,
      pickupId,
      terms,
    };
    return { output: { mailbox, isOpen: false }, batch };
  };

  async #openMailbox(request: Request, offer: EncodedObject<MailboxOfferData>): Promise<Response> {
    const received = await this.#receiveSigned(request, REQUEST_LIMIT);
    if (received instanceof Response) return received;
    const acknowledged = await this.#tasks.run(this.#acknowledgeMailbox, { received, offer });
    if (acknowledged instanceof Response) return acknowledged;
    const { mailbox, isOpen } = acknowledged;
    // why: requests of one mailbox at once can each sign an acknowledgement, and each is
    // answered with the one that opened it.
    const keptMailbox = isOpen ? mailbox : await this.#mailboxes.open(mailbox);
    if (!isOpen && keptMailbox.acknowledgement === mailbox.acknowledgement)
      return this.#answerWith(keptMailbox.acknowledgement, 201);
    // why: the mailboxes are no part of a snapshot: the acknowledgement of one they hold may have been
    // written since the task above began, so it is read in a task that begins after they gave it.
    const renewed = await this.#tasks.run(this.#notary.renew, keptMailbox.acknowledgement);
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
    return waits ? answer(204) : answer(429, `this mailbox holds at most ${terms.quotaBytes} bytes that wait`);
  }

  async #pickUp(request: Request, mailbox: OpenMailbox): Promise<Response> {
    const received = await this.#receiveSigned(request, PICKUP_LIMIT);
    if (received instanceof Response) return received;
    const reading = await this.#tasks.reading();
    const signedRequest = await received.signedObjectHonoredIn(reading, pickupRequestSchema);
    if (signedRequest instanceof Response) return signedRequest;
    const { signature, object } = signedRequest;
    if (object.data.mailbox.link !== mailbox.request)
      return answer(400, `the request picks up at ${object.data.mailbox.link}, not at this mailbox`);
    if (signature.signedIdentity.identity.identifier !== mailbox.identifier)
      return answer(403, "the request is signed for another identifier than the mailbox's account");
    const receipts = object.data.receipts.map(({ link }) => link);
    await this.#mailboxes.drop(mailbox.sendId, receipts);
    const ciphertexts = await batchOf(
      this.#mailboxes.queue(mailbox.sendId, reading.at - mailbox.terms.retentionMilliseconds),
    );
    const pickupAnswer = encodeObject(pickupAnswerSchema, {
      ciphertexts: ciphertexts.map((bytes) => new LinkValue<Uint8Array>(linkOf(bytes))),
    });
    return bundleAnswer(200, encodeBundle(pickupAnswer.link, [pickupAnswer.bytes, ...ciphertexts]));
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

const newId = () => hex.encode(crypto.getRandomValues(new Uint8Array(16)));

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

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

function answer(
  status: number,
  reason: string | null = null,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return new Response(reason, { status, headers: { "access-control-allow-origin": "*", ...headers } });
}

function bundleAnswer(status: number, file: Uint8Array<ArrayBuffer>): Response {
  return new Response(file, { status, headers: { "access-control-allow-origin": "*", "content-type": BUNDLE_TYPE } });
}

export async function loadMailboxService(
  keyring: Pick<Keyring, "signerFor">,
  { origin, terms, tasks, accounts, mailboxes }: ServiceOptions,
): Promise<MailboxService> {
  if (new URL(origin).origin !== origin)
    throw new Error(`${origin} is not an origin, which is a scheme, a host and a port alone`);
  const notary = await tasks.run(signCurrentService, { keyring, origin, terms });
  return new MailboxService(notary, { tasks, accounts, mailboxes });
}

async function signCurrentService(
  {
    keyring,
    origin,
    terms,
  }: { readonly keyring: Pick<Keyring, "signerFor">; readonly origin: string; readonly terms: MailboxTerms },
  reading: Reading,
): Promise<TaskOutcome<Notary>> {
  const notary = await loadNotary(keyring, reading);
  const identity = new LinkValue(notary.identifier);
  const { retentionMilliseconds, quotaBytes, messageLimitBytes } = terms;
  const offers = [
    encodeObject(accountOfferSchema, { identity }),
    encodeObject(mailboxOfferSchema, { identity, retentionMilliseconds, quotaBytes, messageLimitBytes }),
  ];
  const [latest] = await servicesOf(notary.identifier, reading);
  const previous = latest === undefined ? undefined : (await readObject(reading, latest.object, serviceSchema)).data;
  const next: ServiceData = { origin, at: reading.at, offers: offers.map(({ link }) => new LinkValue(link)) };
  if (previous !== undefined && formOf(previous) === formOf(next)) return { output: notary };
  const { batch } = await notary.sign(
    { object: encodeObject(serviceSchema, next), blobs: offers.flatMap((offer) => blobsOf(offer)) },
    reading,
  );
  return { output: notary, batch };
}
