import { identityKit, type SignedIdentityObject } from "@estoc/identity";
import { type DataObject, type Link, type LinkValue, readObject, readObjectNaming } from "@estoc/object";
import { checkHonors, peopleIn } from "@estoc/people";
import type { UnixMilliseconds } from "@estoc/schema";
import type { Reading } from "@estoc/task";
import { servicesOf } from "../locations.ts";
import { type MailboxOfferData, mailboxOfferSchema, serviceSchema } from "../schemas.ts";
import { ServiceOrigin } from "../service-origin.ts";

const { signatures } = identityKit;

export interface HeldService {
  readonly signedIdentity: SignedIdentityObject;
  readonly origin: ServiceOrigin;
  readonly at: UnixMilliseconds;
  readonly link: Link<unknown>;
  readonly mailboxOffers: readonly DataObject<MailboxOfferData>[];
}

async function readMailboxOffers(
  identifier: Link<unknown>,
  links: readonly LinkValue<unknown>[],
  reading: Reading,
): Promise<DataObject<MailboxOfferData>[]> {
  const offers: DataObject<MailboxOfferData>[] = [];
  for (const { link } of links) {
    const offer = await readObjectNaming(reading, link, mailboxOfferSchema);
    if (offer === undefined) continue;
    if (offer.data.identity.link !== identifier)
      throw new Error(`the Service of ${identifier} lists an offer that names another identifier: ${link}`);
    offers.push(offer);
  }
  return offers;
}

export async function readService(link: Link<unknown>, reading: Reading): Promise<HeldService> {
  const serviceSignature = await signatures.read(link, reading);
  await checkHonors(peopleIn(reading), serviceSignature);
  const { signedIdentity, object } = serviceSignature;
  const { origin, at, offers } = (await readObject(reading, object, serviceSchema)).data;
  return {
    signedIdentity,
    origin: new ServiceOrigin(origin),
    at,
    link,
    mailboxOffers: await readMailboxOffers(signedIdentity.identity.identifier, offers, reading),
  };
}

export async function latestServiceOf(identifier: Link<unknown>, reading: Reading): Promise<HeldService | undefined> {
  const [latest] = await servicesOf(identifier, reading);
  return latest === undefined ? undefined : readService(latest.link, reading);
}
