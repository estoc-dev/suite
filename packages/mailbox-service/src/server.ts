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
import { peopleView, receiveIdentityVersion } from "@estoc/people";
import { sendableBlobs, type Task, type Tasks } from "@estoc/store";
import { hex } from "@scure/base";
import type { Accounts } from "./accounts.ts";
import { acknowledgementOfAcceptance } from "./acknowledgements.ts";
import { BUNDLE_TYPE, PICKUP, readBody } from "./http.ts";
import { locationsView } from "./locations.ts";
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

// Anyone can post to a service, and a request is a few small blobs: a
// signature, its signed identity, and what it signs.
const REQUEST_LIMIT = 64 * 1024;
// A pickup request also lists, as receipts, what the receiver is done with of
// the answer before: PICKUP.count ciphertexts at most, each by a link of under
// 128 bytes.
const PICKUP_LIMIT = REQUEST_LIMIT + PICKUP.count * 128;

export interface ServiceOptions {
  /** Set here rather than read from a request, whose host is the requester's to choose. */
  readonly origin: string;
  readonly tasks: Tasks;
  readonly accounts: Accounts;
  readonly mailboxes: Mailboxes;
  /**
   * A mailbox opens on the terms of the offer that the latest Service lists, which another start on
   * the same store may have signed, and keeps them.
   */
  readonly terms: MailboxTerms;
}

type SignedRequest = {
  readonly signature: Signature;
  readonly bundle: Bundle;
};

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

  /** It answers any origin, since no request carries credentials. */
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const [latest, ...earlier] = await this.#tasks.run(async (task) => {
      const locations = await task.view(locationsView);
      const listings: { readonly link: Link<unknown>; readonly offers: readonly Link<unknown>[] }[] = [];
      for (const { link, object } of await locations.servicesOf(this.#notary.identifier, await task.view(peopleView))) {
        const { offers } = (await readObject(task, object, serviceSchema)).data;
        listings.push({ link, offers: offers.map((offer) => offer.link) });
      }
      return listings;
    });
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
    const mailboxOffer = await this.#tasks.run(async (task) => {
      const bytes = await task.get(offer);
      if (bytes === undefined) throw new Error(`the store does not hold ${offer}`);
      return schemaOf(bytes) === accountOfferSchema.link ? undefined : readObject(task, offer, mailboxOfferSchema);
    });
    return mailboxOffer === undefined ? this.#openAccount(request, offer) : this.#openMailbox(request, mailboxOffer);
  }

  /**
   * Whether the signature is honored is asked of the identity versions the service holds once the
   * whole body has come in, however long the sender took to send it. So an agent its root removed
   * is refused even when they have an account, and even for a request that was acknowledged before.
   * The identity version that the signature carries is received in a task before the one that asks,
   * and the service holds it whatever it answers: its root signed it, which does not depend on the
   * request.
   */
  async #answerSigned<T>(
    request: Request,
    limit: number,
    answerIn: (signedRequest: SignedRequest, task: Task) => Promise<Response | T>,
  ): Promise<Response | T> {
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
    const { key, signedIdentity } = signature;
    await this.#tasks.run((task) => receiveIdentityVersion(signedIdentity, task));
    return this.#tasks.run(async (task) => {
      if (await (await task.view(peopleView)).honors(signature)) return answerIn({ signature, bundle }, task);
      return answer(
        403,
        `the signature by ${key.link} is not honored by the identity versions of ${signedIdentity.identity.identifier}`,
      );
    });
  }

  #answerSignedObject<F extends ValueMap, T>(
    request: Request,
    limit: number,
    schema: Schema<F>,
    answerIn: (
      signedRequest: SignedRequest & { readonly object: EncodedObject<F> },
      task: Task,
    ) => Promise<Response | T>,
  ): Promise<Response | T> {
    return this.#answerSigned(request, limit, async (signedRequest, task) => {
      const { signature, bundle } = signedRequest;
      let object: EncodedObject<F>;
      try {
        object = await readObject(bundle, signature.object, schema);
      } catch (error) {
        return answer(400, reasonOf(error));
      }
      return answerIn({ ...signedRequest, object }, task);
    });
  }

  async #openAccount(request: Request, offer: Link<EncodedObject>): Promise<Response> {
    const account = await this.#answerSigned(
      request,
      REQUEST_LIMIT,
      async ({ signature: acceptance, bundle }, task) => {
        if (acceptance.object !== offer) return answer(400, `the acceptance signs ${acceptance.object}, not the offer`);
        const { identifier } = acceptance.signedIdentity.identity;
        if (identifier === this.#notary.identifier) return answer(400, "a service opens no account for itself");
        const heldAcknowledgement = await acknowledgementOfAcceptance(acceptance.link, task);
        const acknowledgement =
          heldAcknowledgement === undefined
            ? (
                await this.#notary.sign(
                  encodeObject(acknowledgementSchema, { acceptance: new LinkValue(acceptance.link), at: task.at }),
                  task,
                  [...bundle.blobs()],
                )
              ).link
            : await this.#notary.renew(heldAcknowledgement, task);
        return { acknowledgement, isNew: await this.#accounts.add(identifier, acknowledgement) };
      },
    );
    if (account instanceof Response) return account;
    return this.#answerWith(account.acknowledgement, account.isNew ? 201 : 200);
  }

  async #openMailbox(request: Request, offer: EncodedObject<MailboxOfferData>): Promise<Response> {
    const opened = await this.#answerSignedObject(
      request,
      REQUEST_LIMIT,
      mailboxRequestSchema,
      async ({ signature, object, bundle }, task) => {
        if (object.data.offer.link !== offer.link)
          return answer(400, `the request asks for ${object.data.offer.link}, not the offer`);
        const { identifier } = signature.signedIdentity.identity;
        if (!(await this.#accounts.has(identifier))) return answer(403, `${identifier} has no account here`);
        const existingMailbox = await this.#mailboxes.mailboxOpenedBy(signature.link);
        if (existingMailbox !== undefined) return { acknowledgement: existingMailbox.acknowledgement, isNew: false };
        const [sendId, pickupId] = [newId(), newId()];
        const acknowledgement = await this.#notary.sign(
          encodeObject(mailboxAcknowledgementSchema, {
            request: new LinkValue(signature.link),
            at: task.at,
            sendId: hex.decode(sendId),
            pickupId: hex.decode(pickupId),
          }),
          task,
          [...mailboxRequestSchema.blobs, ...bundle.blobs()],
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
        // Requests of one mailbox at once can each sign an acknowledgement, and
        // each is answered with the one that opened it.
        const keptMailbox = await this.#mailboxes.open(mailbox);
        return {
          acknowledgement: keptMailbox.acknowledgement,
          isNew: keptMailbox.acknowledgement === acknowledgement.link,
        };
      },
    );
    if (opened instanceof Response) return opened;
    if (opened.isNew) return this.#answerWith(opened.acknowledgement, 201);
    // The mailboxes are no part of a snapshot: the acknowledgement of one they hold may have been
    // written since the task above began, so it is read in a task that begins after they gave it.
    const renewed = await this.#tasks.run((task) => this.#notary.renew(opened.acknowledgement, task));
    return this.#answerWith(renewed, 200);
  }

  async #receive(request: Request, { sendId, terms }: OpenMailbox): Promise<Response> {
    const ciphertext = await readBody(request.body, terms.size);
    if (ciphertext === undefined) return answer(413, `a message to this mailbox holds at most ${terms.size} bytes`);
    return this.#tasks.run(async ({ at }) => {
      const waits = await this.#mailboxes.put(sendId, ciphertext, {
        at,
        since: at - terms.retention,
        quota: terms.quota,
      });
      return waits ? answer(204) : answer(429, `this mailbox holds at most ${terms.quota} bytes that wait`);
    });
  }

  #pickUp(request: Request, mailbox: OpenMailbox): Promise<Response> {
    return this.#answerSignedObject(request, PICKUP_LIMIT, pickupRequestSchema, async ({ signature, object }, task) => {
      if (object.data.mailbox.link !== mailbox.request)
        return answer(400, `the request picks up at ${object.data.mailbox.link}, not at this mailbox`);
      if (signature.signedIdentity.identity.identifier !== mailbox.identifier)
        return answer(403, "the request is signed for another identifier than the mailbox's account");
      const receipts = object.data.receipts.map(({ link }) => link);
      await this.#mailboxes.drop(mailbox.sendId, receipts);
      const ciphertexts = await batchOf(this.#mailboxes.queue(mailbox.sendId, task.at - mailbox.terms.retention));
      const pickupAnswer = encodeObject(pickupAnswerSchema, {
        ciphertexts: ciphertexts.map((bytes) => new LinkValue<Uint8Array>(linkOf(bytes))),
      });
      return bundleAnswer(200, encodeBundle(pickupAnswer.link, [pickupAnswer.bytes, ...ciphertexts]));
    });
  }

  /** An acknowledgement is written by the task before, so its closure is read in a task that begins after. */
  #answerWith(link: Link<unknown>, status: number): Promise<Response> {
    return this.#tasks.run(async (task) => {
      const blobs = (await task.closure(link)).values();
      return bundleAnswer(status, encodeBundle(link, sendableBlobs(blobs)));
    });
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
  // A browser asks before it posts a bundle, or a ciphertext, to another origin.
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
  { origin, terms: { retention, quota, size }, tasks, accounts, mailboxes }: ServiceOptions,
): Promise<MailboxService> {
  if (new URL(origin).origin !== origin)
    throw new Error(`${origin} is not an origin, which is a scheme, a host and a port alone`);
  const notary = await tasks.run(async (task) => {
    const loaded = await loadNotary(keyring, task);
    const identity = new LinkValue(loaded.identifier);
    const offers = [
      encodeObject(accountOfferSchema, { identity }),
      encodeObject(mailboxOfferSchema, { identity, retention, quota, size }),
    ];
    const locations = await task.view(locationsView);
    const [latest] = await locations.servicesOf(loaded.identifier, await task.view(peopleView));
    const previous = latest === undefined ? undefined : (await readObject(task, latest.object, serviceSchema)).data;
    const next: ServiceData = { origin, at: task.at, offers: offers.map(({ link }) => new LinkValue(link)) };
    if (previous === undefined || formOf(previous) !== formOf(next))
      await loaded.sign(
        encodeObject(serviceSchema, next),
        task,
        offers.flatMap((offer) => blobsOf(offer)),
      );
    return loaded;
  });
  return new MailboxService(notary, { tasks, accounts, mailboxes });
}
