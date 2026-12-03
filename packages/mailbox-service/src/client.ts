import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import { identityKit, type Signature, type SignedIdentityObject } from "@estoc/identity";
import { type Arrival, type MailboxData, mailboxSchema, type Pickup } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import {
  AbsentBlob,
  type Bytes,
  decodeObject,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  readObject,
  type Schema,
  schemaOf,
  type ValueMap,
} from "@estoc/object";
import { type Actor, checkHonors, peopleIn } from "@estoc/people";
import type { DataOf, UnixMilliseconds } from "@estoc/schema";
import { type Reading, ReceiveBundleTask, type Tasks } from "@estoc/store";
import { hex } from "@scure/base";
import { acknowledgementOpening } from "./acknowledgements.ts";
import { BUNDLE_TYPE, readBody } from "./http.ts";
import { servicesOf } from "./locations.ts";
import { RecordOpenedMailboxTask } from "./record-opened-mailbox-task.ts";
import {
  type AccountOfferData,
  accountOfferSchema,
  acknowledgementSchema,
  arrivalNoticeSchema,
  type MailboxOfferData,
  type MailboxTerms,
  mailboxAcknowledgementSchema,
  mailboxOfferSchema,
  mailboxRequestSchema,
  type OriginData,
  originSchema,
  pickupAnswerSchema,
  pickupRequestSchema,
  receiptSchema,
  serviceSchema,
} from "./schemas.ts";

const { signatures } = identityKit;

// why: the answers hold an acceptance and a few blobs of the service's, and the client chose the
// service, so this only bounds what it reads.
const ANSWER_LIMIT = 1024 * 1024;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

// why: a redirect would take the request to another origin than the one the client chose, or the
// one the Service names.
const REQUEST = {
  redirect: "error",
  credentials: "omit",
  referrerPolicy: "no-referrer",
} as const satisfies RequestInit;

type HttpTransportData = DataOf<typeof httpTransport.schema>;

/**
 * why: `origin` is where the offer was taken, which a Service that the service signs later at
 * another origin does not change.
 */
type Posting = {
  readonly tasks: Tasks;
  readonly origin: EncodedObject<OriginData>;
};

export interface Account {
  readonly signedIdentity: SignedIdentityObject;
  readonly service: SignedIdentityObject;
  readonly at: UnixMilliseconds;
  readonly link: Link<unknown>;
}

export interface Service {
  readonly signedIdentity: SignedIdentityObject;
  readonly origin: string;
  readonly at: UnixMilliseconds;
  readonly link: Link<unknown>;
  readonly account: AccountOffer | undefined;
  readonly mailbox: MailboxOffer | undefined;
}

type ServiceListing = {
  readonly service: Service;
  readonly accountOffers: readonly AccountOffer[];
  readonly mailboxOffers: readonly MailboxOffer[];
};

export class AccountOffer {
  readonly service: SignedIdentityObject;
  readonly link: Link<EncodedObject<AccountOfferData>>;
  readonly #url: URL;
  readonly #posting: Posting;

  constructor(
    {
      service,
      offer,
      url,
    }: {
      readonly service: SignedIdentityObject;
      readonly offer: Link<EncodedObject<AccountOfferData>>;
      readonly url: URL;
    },
    posting: Posting,
  ) {
    this.service = service;
    this.link = offer;
    this.#url = url;
    this.#posting = posting;
  }

  async accept(actor: Actor): Promise<Account> {
    // why: the service holds the offer, so it is left out.
    const acceptance = await actor.sign({ link: this.link }, await this.#posting.tasks.reading());
    const { signature, data } = await post(
      { url: this.#url, service: this.service, schema: acknowledgementSchema, field: "acceptance" },
      acceptance,
      [],
      this.#posting,
    );
    return {
      signedIdentity: acceptance.signedIdentity,
      service: signature.signedIdentity,
      at: data.at,
      link: signature.link,
    };
  }
}

export class MailboxOffer {
  readonly service: SignedIdentityObject;
  readonly link: Link<EncodedObject<MailboxOfferData>>;
  readonly terms: MailboxTerms;
  readonly #url: URL;
  readonly #posting: Posting;

  constructor(
    {
      service,
      offer,
      url,
    }: {
      readonly service: SignedIdentityObject;
      readonly offer: EncodedObject<MailboxOfferData>;
      readonly url: URL;
    },
    posting: Posting,
  ) {
    const { identity: _, ...terms } = offer.data;
    this.service = service;
    this.link = offer.link;
    this.terms = terms;
    this.#url = url;
    this.#posting = posting;
  }

  async open(actor: Actor, key: Uint8Array): Promise<EncodedObject<HttpTransportData>> {
    const request = encodeObject(mailboxRequestSchema, { offer: new LinkValue(this.link), key });
    // why: the service holds the offer and the schemas, so they are left out.
    const signature = await actor.sign(request, await this.#posting.tasks.reading());
    const { signature: acknowledgement, data } = await post(
      { url: this.#url, service: this.service, schema: mailboxAcknowledgementSchema, field: "request" },
      signature,
      [request.bytes],
      this.#posting,
    );
    const transport = encodeObject(httpTransport.schema, {
      url: new URL(`/${hex.encode(data.sendId)}`, this.#url.origin).href,
    });
    await this.#posting.tasks.run(new RecordOpenedMailboxTask(transport, acknowledgement.link));
    return transport;
  }
}

async function post<K extends string, F extends Readonly<Record<K, LinkValue<unknown>>> & ValueMap>(
  to: {
    readonly url: URL;
    readonly service: SignedIdentityObject;
    readonly schema: Schema<F>;
    readonly field: K;
  },
  signature: Signature,
  blobs: readonly Bytes<unknown>[],
  { tasks, origin }: Posting,
): Promise<{ readonly signature: Signature; readonly data: F }> {
  const answer = await postSigned(to.url, signature, blobs, [200, 201]);
  await tasks.run(new ReceiveBundleTask(answer, origin));
  const reading = await tasks.reading();
  const people = peopleIn(reading);
  const acknowledgement = await signatures.read(answer.link, reading);
  await checkHonors(people, acknowledgement);
  const service = await people.personIdentifiedBy(to.service.identity.identifier);
  if (service?.hasSigned(acknowledgement) !== true) {
    throw new Error("the acknowledgement is signed for another identifier than the service's");
  }
  const { data } = await readObject(reading, acknowledgement.object, to.schema);
  const acknowledgedSignature = data[to.field].link;
  if (acknowledgedSignature !== signature.link)
    throw new Error(`the acknowledgement is of ${acknowledgedSignature}, not the one sent`);
  return { signature: acknowledgement, data };
}

class ServicePickup implements Pickup {
  readonly mailbox: Link<EncodedObject<MailboxData>>;
  readonly #request: Link<unknown>;
  readonly #url: URL;
  readonly #actor: Actor;
  readonly #tasks: Tasks;

  constructor(
    target: {
      readonly mailbox: Link<EncodedObject<MailboxData>>;
      readonly request: Link<unknown>;
      readonly url: URL;
    },
    actor: Actor,
    tasks: Tasks,
  ) {
    this.mailbox = target.mailbox;
    this.#request = target.request;
    this.#url = target.url;
    this.#actor = actor;
    this.#tasks = tasks;
  }

  /**
   * why: all that an answer lists is handed out, with no telling what was handed before: it asks
   * again only once it has gone through an answer, and the service does the messages of a socket in
   * the order they came, so an answer is of what waits once the receipts sent before are done.
   */
  async *arrivals(signal?: AbortSignal): AsyncGenerator<Arrival> {
    if (signal?.aborted) return;
    const connection = new Connection(this.#url);
    const close = () => connection.close();
    // why: an abort while the consumer holds an arrival runs nothing here until it asks for the next
    // one, which it may not, so the listener goes by itself then.
    signal?.addEventListener("abort", close, { once: true });
    const mailbox = new LinkValue(this.#request);
    try {
      while (!signal?.aborted) {
        await this.#send(encodeObject(pickupRequestSchema, { mailbox }), connection);
        const answer = await nextAnswerOn(connection);
        if (answer === undefined) return;
        const { ciphertexts } = decodeObject(answer.root, pickupAnswerSchema).data;
        if (ciphertexts.length === 0) return;
        for (const { link } of ciphertexts) {
          const ciphertext = answer.get(link);
          if (ciphertext === undefined) throw new Error(`the service's answer lists ${link} and does not hold it`);
          if (signal?.aborted) return;
          const receipt = encodeObject(receiptSchema, { mailbox, ciphertext: new LinkValue(link) });
          yield { ciphertext, drop: () => this.#send(receipt, connection) };
        }
      }
    } catch (error) {
      if (!signal?.aborted) throw error;
    } finally {
      signal?.removeEventListener("abort", close);
      connection.close();
    }
  }

  /**
   * why: the connection begins each of what the message waits for, rather than the actor signing over
   * a reading awaited here: an actor may ask a person to sign, and what is signed once the connection
   * closed goes to no one.
   */
  async #send(object: EncodedObject & { readonly bytes: Uint8Array }, connection: Connection): Promise<void> {
    const reading = await connection.beginWhileOpen(() => this.#tasks.reading());
    if (reading === undefined) return;
    const signature = await connection.beginWhileOpen(() => this.#actor.sign(object, reading));
    if (signature === undefined) return;
    await connection.send(encodeBundle(signature.link, [...signature.blobs, object.bytes]));
  }
}

async function nextAnswerOn(connection: Connection): Promise<Bundle | undefined> {
  for (;;) {
    const message = await connection.nextMessage();
    if (message === undefined) return undefined;
    const bundle = decodeBundle(message);
    if (schemaOf(bundle.root) !== arrivalNoticeSchema.link) return bundle;
  }
}

const NORMAL_CLOSE_CODE = 1000;

/**
 * - why: a socket gives its messages to a listener, and a pickup asks for one at a time.
 * - why: a receiver that is keeping an arrival when its signal aborts drops it once kept, and the
 *   pickup ended as it asked, so this end closing is no failure: from then on it begins and sends
 *   nothing and gives undefined. The service closing is thrown, which tells whoever drops then that
 *   no receipt went.
 */
class Connection {
  readonly #socket: WebSocket;
  readonly #messages: Uint8Array[] = [];
  #isClosed = false;
  #failure: Error | undefined;
  #notify = () => {};
  readonly #stepEnds = new Set<() => void>();

  constructor(url: URL) {
    this.#socket = new WebSocket(url);
    this.#socket.binaryType = "arraybuffer";
    this.#socket.addEventListener("open", () => this.#notify());
    this.#socket.addEventListener("message", ({ data }) => {
      this.#messages.push(new Uint8Array(data as ArrayBuffer));
      this.#notify();
    });
    this.#socket.addEventListener("close", ({ code, reason }) =>
      this.#endWaits(new Error(`the service closed the pickup with ${code}${reason === "" ? "" : `: ${reason}`}`)),
    );
  }

  async beginWhileOpen<T>(step: () => Promise<T>): Promise<T | undefined> {
    await this.#until(() => this.#socket.readyState === WebSocket.OPEN);
    if (!this.#isClosed) {
      // why: the step waits for the close through a promise of its own, which goes with it, rather
      // than one of the connection, which would keep each step that ended until the close.
      let end = () => {};
      const closed = new Promise<undefined>((resolve) => (end = () => resolve(undefined)));
      this.#stepEnds.add(end);
      try {
        const result = await Promise.race([step(), closed]);
        if (!this.#isClosed) return result;
      } finally {
        this.#stepEnds.delete(end);
      }
    }
    if (this.#failure !== undefined) throw this.#failure;
    return undefined;
  }

  async send(message: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.#until(() => this.#socket.readyState === WebSocket.OPEN);
    if (this.#failure !== undefined) throw this.#failure;
    if (!this.#isClosed) this.#socket.send(message);
  }

  async nextMessage(): Promise<Uint8Array | undefined> {
    await this.#until(() => this.#messages.length > 0);
    const message = this.#messages.shift();
    if (message === undefined && this.#failure !== undefined) throw this.#failure;
    return message;
  }

  close(): void {
    this.#endWaits();
    this.#socket.close(NORMAL_CLOSE_CODE);
  }

  #endWaits(failure?: Error): void {
    if (this.#isClosed) return;
    this.#isClosed = true;
    this.#failure = failure;
    this.#notify();
    for (const end of this.#stepEnds) end();
  }

  async #until(isReady: () => boolean): Promise<void> {
    while (!isReady() && !this.#isClosed) await new Promise<void>((resolve) => (this.#notify = resolve));
  }
}

export class Services {
  readonly #tasks: Tasks;

  constructor(tasks: Tasks) {
    this.#tasks = tasks;
  }

  /**
   * - why: what the origin answers over TLS is the service's, so the identity that signed the
   *   Service is taken as the service's.
   * - why: the answer is kept as come in from the origin before it is read, so the store holds a
   *   Service that is refused here, and what looks for the Service of its identifier reads this one
   *   as it does one that came in at a mailbox.
   */
  async fetch(origin: string): Promise<Service> {
    checkOrigin(origin);
    const bundle = await bundleIn(await fetch(new URL("/", origin), REQUEST), [200]);
    await this.#tasks.run(new ReceiveBundleTask(bundle, originObjectOf(origin)));
    const { service } = await this.#read(bundle.link, await this.#tasks.reading());
    if (service.origin !== origin) throw new Error(`the Service at ${origin} names ${service.origin}`);
    return service;
  }

  async latestOf(signedIdentity: SignedIdentityObject): Promise<Service | undefined> {
    const listing = await this.#latestOf(signedIdentity.identity.identifier, await this.#tasks.reading());
    return listing?.service;
  }

  async accountOffer(link: Link<EncodedObject<AccountOfferData>>): Promise<AccountOffer> {
    return this.#listedOffer(link, accountOfferSchema, ({ accountOffers }) => accountOffers);
  }

  async mailboxOffer(link: Link<EncodedObject<MailboxOfferData>>): Promise<MailboxOffer> {
    return this.#listedOffer(link, mailboxOfferSchema, ({ mailboxOffers }) => mailboxOffers);
  }

  async pickup(mailbox: Link<EncodedObject<MailboxData>>, actor: Actor): Promise<Pickup> {
    const reading = await this.#tasks.reading();
    const { key, transport } = (await readObject(reading, mailbox, mailboxSchema)).data;
    const link = await acknowledgementOpening(transport.link, reading);
    if (link === undefined) throw new Error(`the store has no record of opening a mailbox at ${transport.link}`);
    // why: the acknowledgement says only where to pick up, which a later identity version of the
    // service that does not list the key that signed it does not change.
    const { signedIdentity, object } = await signatures.read(link, reading);
    const { request, pickupId } = (await readObject(reading, object, mailboxAcknowledgementSchema)).data;
    const { object: requestObject } = (await readObject(reading, request.link, signatures.schema)).data;
    const { key: requestedKey } = (await readObject(reading, requestObject.link, mailboxRequestSchema)).data;
    if (requestedKey.length !== key.length || requestedKey.some((byte, at) => byte !== key[at]))
      throw new Error(`${mailbox} names another key than the one its transport was opened for`);
    const { identifier } = signedIdentity.identity;
    const listing = await this.#latestOf(identifier, reading);
    if (listing === undefined) throw new Error(`the store holds no Service of ${identifier}`);
    const url = new URL(`/${hex.encode(pickupId)}`, listing.service.origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return new ServicePickup({ mailbox, request: request.link, url }, actor, this.#tasks);
  }

  async #latestOf(identifier: Link<unknown>, reading: Reading): Promise<ServiceListing | undefined> {
    const [latest] = await servicesOf(identifier, reading);
    return latest === undefined ? undefined : this.#read(latest.link, reading);
  }

  async #listedOffer<
    F extends ValueMap & { readonly identity: LinkValue<unknown> },
    O extends AccountOffer | MailboxOffer,
  >(link: Link<EncodedObject<F>>, schema: Schema<F>, offersOf: (listing: ServiceListing) => readonly O[]): Promise<O> {
    const reading = await this.#tasks.reading();
    const identifier = (await readObject(reading, link, schema)).data.identity.link;
    const listing = await this.#latestOf(identifier, reading);
    if (listing === undefined) throw new Error(`the store holds no Service of ${identifier}`);
    const offer = offersOf(listing).find((listed) => listed.link === link);
    if (offer === undefined)
      throw new Error(`the latest Service of ${identifier} that the store holds does not offer ${link}`);
    return offer;
  }

  async #read(link: Link<unknown>, reading: Reading): Promise<ServiceListing> {
    const people = peopleIn(reading);
    const serviceSignature = await signatures.read(link, reading);
    await checkHonors(people, serviceSignature);
    const { signedIdentity, object } = serviceSignature;
    const { identifier } = signedIdentity.identity;
    const { origin, at, offers } = (await readObject(reading, object, serviceSchema)).data;
    checkOrigin(origin);
    const posting = { tasks: this.#tasks, origin: originObjectOf(origin) };
    const accountOffers: AccountOffer[] = [];
    const mailboxOffers: MailboxOffer[] = [];
    for (const { link: listed } of offers) {
      const bytes: Uint8Array | undefined = await reading.get(listed);
      if (bytes === undefined) throw new AbsentBlob(listed);
      const schema = schemaOf(bytes);
      const url = new URL(`/${listed}`, origin);
      if (schema === accountOfferSchema.link) {
        const offer = decodeObject(bytes, accountOfferSchema);
        if (offer.data.identity.link !== identifier) {
          throw new Error(`the Service of ${identifier} lists an account offer that names another identifier`);
        }
        accountOffers.push(new AccountOffer({ service: signedIdentity, offer: offer.link, url }, posting));
      } else if (schema === mailboxOfferSchema.link) {
        const offer = decodeObject(bytes, mailboxOfferSchema);
        if (offer.data.identity.link !== identifier) {
          throw new Error(`the Service of ${identifier} lists a mailbox offer that names another identifier`);
        }
        mailboxOffers.push(new MailboxOffer({ service: signedIdentity, offer, url }, posting));
      }
    }
    const service = { signedIdentity, origin, at, link, account: accountOffers[0], mailbox: mailboxOffers[0] };
    return { service, accountOffers, mailboxOffers };
  }
}

const originObjectOf = (origin: string): EncodedObject<OriginData> => encodeObject(originSchema, { origin });

// why: plain http is for the client's own machine alone, as in development: on first contact the
// origin is what makes a Service the service's, and only TLS says that an answer came from it.
function checkOrigin(origin: string): void {
  const url = new URL(origin);
  if (url.origin !== origin) throw new Error(`${origin} is not an origin, which is a scheme, a host and a port alone`);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) {
    throw new Error(`a service is reached over https, or over http on this machine, not at ${origin}`);
  }
}

async function postSigned(
  url: URL,
  signature: Signature,
  blobs: readonly Bytes<unknown>[],
  statuses: readonly number[],
): Promise<Bundle> {
  const body = encodeBundle(signature.link, [...signature.blobs, ...blobs]);
  const init = { ...REQUEST, method: "POST", headers: { "content-type": BUNDLE_TYPE }, body };
  return bundleIn(await fetch(url, init), statuses);
}

async function bundleIn(response: Response, statuses: readonly number[]): Promise<Bundle> {
  if (!statuses.includes(response.status)) {
    const reason = await response.text();
    throw new Error(`the service answered ${response.status}${reason === "" ? "" : `: ${reason}`}`);
  }
  const file = await readBody(response.body, ANSWER_LIMIT);
  if (file === undefined) throw new Error(`the service answered more than ${ANSWER_LIMIT} bytes`);
  return decodeBundle(file);
}
