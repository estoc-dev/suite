import type { Client } from "@estoc/app";
import { makeCard } from "@estoc/correspondence";
import { ed25519 } from "@estoc/identity";
import { createIdentity } from "@estoc/keyring";
import { acceptAccountOffer, fetchService, openInbox } from "@estoc/mailbox-service";

/**
 * why: the Service is fetched before the identity is created, so a service that is not reached or that
 * offers no account or no mailbox leaves no identity in the store. A start that fails once the identity
 * is created leaves one that makes no card, and the next start creates another.
 */
export async function makeCardAtService(
  source: Pick<Client, "perform">,
  serviceOrigin: string,
  name: string,
): Promise<void> {
  const { accountOffers, mailboxOffers } = (await source.perform(fetchService, { origin: serviceOrigin })).result.data;
  const [accountOffer] = accountOffers;
  const [mailboxOffer] = mailboxOffers;
  if (accountOffer === undefined) throw new Error(`the service at ${serviceOrigin} offers no account`);
  if (mailboxOffer === undefined) throw new Error(`the service at ${serviceOrigin} offers no mailbox`);
  const actor = (await source.perform(createIdentity, { scheme: ed25519.name })).result.data.signedIdentity;
  await source.perform(acceptAccountOffer, { actor, offer: accountOffer });
  const { mailbox } = (await source.perform(openInbox, { actor, offer: mailboxOffer })).result.data;
  await source.perform(makeCard, { actor, name, mailbox });
}
