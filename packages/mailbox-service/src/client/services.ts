import type { SignedIdentityObject } from "@estoc/identity";
import {
  type Link,
  type LinkValue,
  readObject,
  type SchemaObject,
  type TypedObject,
  type ValueMap,
} from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import { type Reading, ReceiveBundleTask, type Tasks } from "@estoc/task";
import { type AccountOfferData, accountOfferSchema, type MailboxOfferData, mailboxOfferSchema } from "../schemas.ts";
import { ServiceOrigin } from "../service-origin.ts";
import { AccountOffer, MailboxOffer, OfferingService } from "./offers.ts";
import { fetchBundle } from "./requests.ts";
import { type HeldService, latestServiceOf, readService } from "./service.ts";

export interface Service {
  readonly signedIdentity: SignedIdentityObject;
  readonly origin: string;
  readonly at: UnixMilliseconds;
  readonly link: Link<unknown>;
  readonly accountOffers: readonly AccountOffer[];
  readonly mailboxOffers: readonly MailboxOffer[];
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
    const fetchedOrigin = new ServiceOrigin(origin);
    const bundle = await fetchBundle(fetchedOrigin.urlAt("/"));
    await this.#tasks.run(new ReceiveBundleTask(bundle, fetchedOrigin.object));
    const service = this.#serviceOf(await readService(bundle.link, await this.#tasks.reading()));
    if (service.origin !== origin) throw new Error(`the Service at ${origin} names ${service.origin}`);
    return service;
  }

  async latestOf(signedIdentity: SignedIdentityObject): Promise<Service | undefined> {
    return this.#latestOf(signedIdentity.identity.identifier, await this.#tasks.reading());
  }

  async accountOffer(link: Link<TypedObject<AccountOfferData>>): Promise<AccountOffer> {
    return this.#listedOffer(link, accountOfferSchema, ({ accountOffers }) => accountOffers);
  }

  async mailboxOffer(link: Link<TypedObject<MailboxOfferData>>): Promise<MailboxOffer> {
    return this.#listedOffer(link, mailboxOfferSchema, ({ mailboxOffers }) => mailboxOffers);
  }

  async #latestOf(identifier: Link<unknown>, reading: Reading): Promise<Service | undefined> {
    const latest = await latestServiceOf(identifier, reading);
    return latest === undefined ? undefined : this.#serviceOf(latest);
  }

  async #listedOffer<
    F extends ValueMap & { readonly identity: LinkValue<unknown> },
    O extends AccountOffer | MailboxOffer,
  >(link: Link<TypedObject<F>>, schema: SchemaObject<F>, offersOf: (service: Service) => readonly O[]): Promise<O> {
    const reading = await this.#tasks.reading();
    const identifier = (await readObject(reading, link, schema)).data.identity.link;
    const service = await this.#latestOf(identifier, reading);
    if (service === undefined) throw new Error(`the store holds no Service of ${identifier}`);
    const offer = offersOf(service).find((listed) => listed.link === link);
    if (offer === undefined)
      throw new Error(`the latest Service of ${identifier} that the store holds does not offer ${link}`);
    return offer;
  }

  #serviceOf({ signedIdentity, origin, at, link, accountOffers, mailboxOffers }: HeldService): Service {
    const offeringService = new OfferingService(signedIdentity, origin, this.#tasks);
    return {
      signedIdentity,
      origin: origin.toString(),
      at,
      link,
      accountOffers: accountOffers.map((offer) => new AccountOffer(offer.link, offeringService)),
      mailboxOffers: mailboxOffers.map((offer) => new MailboxOffer(offer, offeringService)),
    };
  }
}
