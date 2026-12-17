import type { Client } from "@estoc/app";
import { acceptAccountOffer, fetchService, openInbox } from "@estoc/carrier";
import { makeCard } from "@estoc/correspondence";
import { ed25519 } from "@estoc/identity";
import { createIdentity } from "@estoc/keyring";

/**
 * why: the Service is fetched before the identity is created, so a service that is not reached or that
 * offers no account or no mailbox leaves no identity in the store. A start that fails once the identity
 * is created leaves one that makes no card, and the next start creates another.
 */
export async function makeCardAtCarrier(
  source: Pick<Client, "perform">,
  carrierOrigin: string,
  name: string,
): Promise<void> {
  const { accountOffers, mailboxOffers } = (await source.perform(fetchService, { origin: carrierOrigin })).result.data;
  const [accountOffer] = accountOffers;
  const [mailboxOffer] = mailboxOffers;
  if (accountOffer === undefined) throw new Error(`the carrier at ${carrierOrigin} offers no account`);
  if (mailboxOffer === undefined) throw new Error(`the carrier at ${carrierOrigin} offers no mailbox`);
  const actor = (await source.perform(createIdentity, { scheme: ed25519.name })).result.data.signedIdentity;
  await source.perform(acceptAccountOffer, { actor, offer: accountOffer });
  const { mailbox } = (await source.perform(openInbox, { actor, offer: mailboxOffer })).result.data;
  await source.perform(makeCard, { actor, name, mailbox });
}
