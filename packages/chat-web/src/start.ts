import type { Client } from "@estoc/app";
import { makeCard } from "@estoc/correspondence";
import { ed25519 } from "@estoc/identity";
import { createIdentity } from "@estoc/keyring";
import { acceptAccountOffer, fetchService, offersOfService, openInbox } from "@estoc/mailbox-service";
import { LinkValue } from "@estoc/object";

/**
 * why: the Service is fetched before the identity is created, so a service that is not reached leaves
 * no identity in the store. One that fails later leaves an identity that makes no card, and the next
 * start creates another.
 */
export async function makeCardAtService(
  source: Pick<Client, "perform" | "get">,
  serviceOrigin: string,
  name: string,
): Promise<void> {
  const { service } = (await source.perform(fetchService, { origin: serviceOrigin })).result.data;
  const { accountOffers, mailboxOffers } = await offersOfService(service.link, source);
  const [accountOffer] = accountOffers;
  const [mailboxOffer] = mailboxOffers;
  if (accountOffer === undefined) throw new Error(`the service at ${serviceOrigin} offers no account`);
  if (mailboxOffer === undefined) throw new Error(`the service at ${serviceOrigin} offers no mailbox`);
  const actor = (await source.perform(createIdentity, { scheme: ed25519.name })).result.data.signedIdentity;
  await source.perform(acceptAccountOffer, { actor, offer: new LinkValue(accountOffer.link) });
  const { mailbox } = (await source.perform(openInbox, { actor, offer: new LinkValue(mailboxOffer.link) })).result.data;
  await source.perform(makeCard, { actor, name, mailbox });
}
