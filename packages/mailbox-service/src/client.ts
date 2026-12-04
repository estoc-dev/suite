import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import { Caller } from "@estoc/channel";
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
  linkOf,
  readObject,
  type Schema,
  schemaOf,
  type ValueMap,
} from "@estoc/object";
import { type Actor, checkHonors, peopleIn } from "@estoc/people";
import type { DataOf, UnixMilliseconds } from "@estoc/schema";
import { type Reading, ReceiveBundleTask, type Tasks } from "@estoc/store";
import { socketChannel } from "@estoc/websocket";
import { hex } from "@scure/base";
import { acknowledgementOpening } from "./acknowledgements.ts";
import { BUNDLE_TYPE, readBody } from "./http.ts";
import { servicesOf } from "./locations.ts";
import { dropCall, pickUpCall } from "./pickup-calls.ts";
import { RecordOpenedMailboxTask } from "./record-opened-mailbox-task.ts";
import {
  type AccountOfferData,
  accountOfferSchema,
  acknowledgementSchema,
  type MailboxOfferData,
  type MailboxTerms,
  mailboxAcknowledgementSchema,
  mailboxOfferSchema,
  mailboxRequestSchema,
  type OriginData,
  originSchema,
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
  readonly #reading: () => Promise<Reading>;

  constructor(
    target: {
      readonly mailbox: Link<EncodedObject<MailboxData>>;
      readonly request: Link<unknown>;
      readonly url: URL;
    },
    actor: Actor,
    reading: () => Promise<Reading>,
  ) {
    this.mailbox = target.mailbox;
    this.#request = target.request;
    this.#url = target.url;
    this.#actor = actor;
    this.#reading = reading;
  }

  /**
   * why: it keeps no account of what it handed out. The service is asked again only once the receiver
   * asks for more than the answer before held, by when the receiver has dropped what it is done with,
   * so all that the next answer holds is handed out.
   */
  async *arrivals(signal?: AbortSignal): AsyncGenerator<Arrival> {
    if (signal?.aborted) return;
    const channel = socketChannel(new WebSocket(this.#url));
    const caller = new Caller(channel);
    const close = () => channel.close();
    signal?.addEventListener("abort", close, { once: true });
    try {
      for (;;) {
        const request = encodeObject(pickupRequestSchema, { mailbox: new LinkValue(this.#request) });
        const { ciphertexts } = await caller.call(pickUpCall, { request: await this.#signAsFile(request) });
        if (ciphertexts.length === 0) return;
        for (const ciphertext of ciphertexts) {
          if (signal?.aborted) return;
          yield { ciphertext, drop: () => this.#drop(ciphertext, caller) };
        }
      }
    } catch (error) {
      if (signal?.aborted !== true) throw error;
    } finally {
      signal?.removeEventListener("abort", close);
      channel.close();
    }
  }

  async #drop(ciphertext: Uint8Array, caller: Caller): Promise<void> {
    const receipt = encodeObject(receiptSchema, {
      mailbox: new LinkValue(this.#request),
      ciphertext: new LinkValue(linkOf(ciphertext)),
    });
    await caller.call(dropCall, { receipt: await this.#signAsFile(receipt) });
  }

  async #signAsFile(object: EncodedObject): Promise<Uint8Array<ArrayBuffer>> {
    const signature = await this.#actor.sign(object, await this.#reading());
    return encodeBundle(signature.link, [...signature.blobs, object.bytes]);
  }
}

export class ServiceMailbox {
  readonly mailbox: Link<EncodedObject<MailboxData>>;
  readonly opener: SignedIdentityObject;
  readonly #request: Link<unknown>;
  readonly #pickupUrl: URL;

  constructor(target: {
    readonly mailbox: Link<EncodedObject<MailboxData>>;
    readonly opener: SignedIdentityObject;
    readonly request: Link<unknown>;
    readonly pickupUrl: URL;
  }) {
    this.mailbox = target.mailbox;
    this.opener = target.opener;
    this.#request = target.request;
    this.#pickupUrl = target.pickupUrl;
  }

  pickup(actor: Actor, reading: () => Promise<Reading>): Pickup {
    return new ServicePickup({ mailbox: this.mailbox, request: this.#request, url: this.#pickupUrl }, actor, reading);
  }
}

/**
 * why: a store holds mailboxes that it did not open at a service, as those of others are, so one with
 * no record of its opening is answered with none rather than thrown.
 */
export async function serviceMailboxAt(
  mailbox: Link<EncodedObject<MailboxData>>,
  reading: Reading,
): Promise<ServiceMailbox | undefined> {
  const { key, transport } = (await readObject(reading, mailbox, mailboxSchema)).data;
  const link = await acknowledgementOpening(transport.link, reading);
  if (link === undefined) return undefined;
  // why: the signature is verified, and not held to the current identity version of the service: what
  // the store recorded as opened stays so, though a later version takes out the key that signed it.
  const { signedIdentity, object } = await signatures.read(link, reading);
  const { request, pickupId } = (await readObject(reading, object, mailboxAcknowledgementSchema)).data;
  const requestSignature = await signatures.read(request.link, reading);
  const { key: requestedKey } = (await readObject(reading, requestSignature.object, mailboxRequestSchema)).data;
  // why: the record at this transport is of the mailbox of another key, which leaves this one with none.
  if (requestedKey.length !== key.length || requestedKey.some((byte, at) => byte !== key[at])) return undefined;
  const { identifier } = signedIdentity.identity;
  const [latest] = await servicesOf(identifier, reading);
  if (latest === undefined) throw new Error(`the store holds no Service of ${identifier}`);
  const { origin } = await readService(latest.link, reading);
  return new ServiceMailbox({
    mailbox,
    opener: requestSignature.signedIdentity,
    request: request.link,
    pickupUrl: new URL(`/${hex.encode(pickupId)}`, origin),
  });
}

/**
 * why: a Service is read whole, whatever part of it is asked for, so one that is refused for an offer
 * that it lists is refused as where to pick up as well.
 */
async function readService(link: Link<unknown>, reading: Reading) {
  const serviceSignature = await signatures.read(link, reading);
  await checkHonors(peopleIn(reading), serviceSignature);
  const { signedIdentity, object } = serviceSignature;
  const { identifier } = signedIdentity.identity;
  const { origin, at, offers } = (await readObject(reading, object, serviceSchema)).data;
  checkOrigin(origin);
  const accountOfferObjects: EncodedObject<AccountOfferData>[] = [];
  const mailboxOfferObjects: EncodedObject<MailboxOfferData>[] = [];
  for (const { link: listed } of offers) {
    const bytes: Uint8Array | undefined = await reading.get(listed);
    if (bytes === undefined) throw new AbsentBlob(listed);
    const schema = schemaOf(bytes);
    if (schema === accountOfferSchema.link) {
      const offer = decodeObject(bytes, accountOfferSchema);
      if (offer.data.identity.link !== identifier) {
        throw new Error(`the Service of ${identifier} lists an account offer that names another identifier`);
      }
      accountOfferObjects.push(offer);
    } else if (schema === mailboxOfferSchema.link) {
      const offer = decodeObject(bytes, mailboxOfferSchema);
      if (offer.data.identity.link !== identifier) {
        throw new Error(`the Service of ${identifier} lists a mailbox offer that names another identifier`);
      }
      mailboxOfferObjects.push(offer);
    }
  }
  return { signedIdentity, origin, at, accountOfferObjects, mailboxOfferObjects };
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
    const { signedIdentity, origin, at, accountOfferObjects, mailboxOfferObjects } = await readService(link, reading);
    const posting = { tasks: this.#tasks, origin: originObjectOf(origin) };
    const urlOf = (offer: Link<unknown>) => new URL(`/${offer}`, origin);
    const accountOffers = accountOfferObjects.map(
      (offer) => new AccountOffer({ service: signedIdentity, offer: offer.link, url: urlOf(offer.link) }, posting),
    );
    const mailboxOffers = mailboxOfferObjects.map(
      (offer) => new MailboxOffer({ service: signedIdentity, offer, url: urlOf(offer.link) }, posting),
    );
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
