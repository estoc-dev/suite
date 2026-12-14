import { identityKit, type SignedIdentityObject } from "@estoc/identity";
import {
  type Link,
  type LinkValue,
  readBlob,
  readObject,
  type SchemaObject,
  TypedObject,
  UntypedObject,
  type ValueMap,
} from "@estoc/object";
import { checkHonors, peopleIn } from "@estoc/people";
import type { UnixMilliseconds } from "@estoc/schema";
import type { Reading } from "@estoc/task";
import { servicesOf } from "../locations.ts";
import {
  type AccountOfferData,
  accountOfferSchema,
  type MailboxOfferData,
  mailboxOfferSchema,
  serviceSchema,
} from "../schemas.ts";
import { ServiceOrigin } from "../service-origin.ts";

const { signatures } = identityKit;

export interface HeldService {
  readonly signedIdentity: SignedIdentityObject;
  readonly origin: ServiceOrigin;
  readonly at: UnixMilliseconds;
  readonly link: Link<unknown>;
  readonly accountOffers: readonly TypedObject<AccountOfferData>[];
  readonly mailboxOffers: readonly TypedObject<MailboxOfferData>[];
}

async function offersOfSchema<F extends ValueMap & { readonly identity: LinkValue<unknown> }>(
  schema: SchemaObject<F>,
  listing: { readonly identifier: Link<unknown>; readonly offers: readonly LinkValue<unknown>[] },
  reading: Reading,
): Promise<TypedObject<F>[]> {
  const offers: TypedObject<F>[] = [];
  for (const { link } of listing.offers) {
    const blob = await readBlob(reading, link);
    if (new UntypedObject(blob).descriptor !== schema.link) continue;
    const offer = new TypedObject(blob, schema);
    if (offer.data.identity.link !== listing.identifier) {
      throw new Error(`the Service of ${listing.identifier} lists an offer that names another identifier: ${link}`);
    }
    offers.push(offer);
  }
  return offers;
}

/**
 * why: a Service is read whole, whatever part of it is asked for, so one that is refused for an offer
 * that it lists is refused as where to pick up as well.
 */
export async function readService(link: Link<unknown>, reading: Reading): Promise<HeldService> {
  const serviceSignature = await signatures.read(link, reading);
  await checkHonors(peopleIn(reading), serviceSignature);
  const { signedIdentity, object } = serviceSignature;
  const { origin, at, offers } = (await readObject(reading, object, serviceSchema)).data;
  const listing = { identifier: signedIdentity.identity.identifier, offers };
  return {
    signedIdentity,
    origin: new ServiceOrigin(origin),
    at,
    link,
    accountOffers: await offersOfSchema(accountOfferSchema, listing, reading),
    mailboxOffers: await offersOfSchema(mailboxOfferSchema, listing, reading),
  };
}

export async function latestServiceOf(identifier: Link<unknown>, reading: Reading): Promise<HeldService | undefined> {
  const [latest] = await servicesOf(identifier, reading);
  return latest === undefined ? undefined : readService(latest.link, reading);
}
