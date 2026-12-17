import type { SignedIdentityObject } from "@estoc/identity";
import { type DataObject, type Link, readObject } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import { ReceiveBundleTask, type Tasks } from "@estoc/task";
import { type MailboxOfferData, mailboxOfferSchema } from "../schemas.ts";
import { ServiceOrigin } from "../service-origin.ts";
import { MailboxOffer } from "./mailbox-offer.ts";
import { fetchBundle } from "./requests.ts";
import { type HeldService, latestServiceOf, readService } from "./service.ts";

export interface Service {
  readonly signedIdentity: SignedIdentityObject;
  readonly origin: string;
  readonly at: UnixMilliseconds;
  readonly link: Link<unknown>;
  readonly mailboxOffers: readonly MailboxOffer[];
}

export class Services {
  readonly #tasks: Tasks;

  constructor(tasks: Tasks) {
    this.#tasks = tasks;
  }

  /**
   * - why: what the origin answers over TLS is the carrier's, so the identity that signed the
   *   Service is taken as the carrier's.
   * - why: the answer is kept as come in from the origin before it is read, so the store holds a
   *   Service that is refused here, and what looks for the Service of its identifier reads this one
   *   as it does one that came in at a mailbox.
   */
  async fetch(origin: string): Promise<Service> {
    const fetchedOrigin = new ServiceOrigin(origin);
    const bundle = await fetchBundle(fetchedOrigin.urlAt("/"));
    await this.#tasks.run(new ReceiveBundleTask(bundle, fetchedOrigin.object));
    const service = serviceOf(await readService(bundle.link, await this.#tasks.reading()));
    if (service.origin !== origin) throw new Error(`the Service at ${origin} names ${service.origin}`);
    return service;
  }

  async latestOf(signedIdentity: SignedIdentityObject): Promise<Service | undefined> {
    const latest = await latestServiceOf(signedIdentity.identity.identifier, await this.#tasks.reading());
    return latest === undefined ? undefined : serviceOf(latest);
  }

  async mailboxOffer(link: Link<DataObject<MailboxOfferData>>): Promise<MailboxOffer> {
    const reading = await this.#tasks.reading();
    const identifier = (await readObject(reading, link, mailboxOfferSchema)).data.identity.link;
    const service = await latestServiceOf(identifier, reading);
    if (service === undefined) throw new Error(`the store holds no Service of ${identifier}`);
    const offer = serviceOf(service).mailboxOffers.find((listed) => listed.link === link);
    if (offer === undefined)
      throw new Error(`the latest Service of ${identifier} that the store holds does not offer ${link}`);
    return offer;
  }
}

function serviceOf({ origin, mailboxOffers, ...held }: HeldService): Service {
  return {
    ...held,
    origin: origin.toString(),
    mailboxOffers: mailboxOffers.map((offer) => new MailboxOffer(offer, origin)),
  };
}
