import type { Client } from "@estoc/app";
import { fetchService, openInbox } from "@estoc/carrier";
import { makeCard } from "@estoc/correspondence";
import { ed25519 } from "@estoc/identity";
import { createIdentity } from "@estoc/keyring";

/**
 * why: the mailbox is opened before the identity is created, so a carrier that is not reached, that offers
 * no mailbox or that does not open one leaves no identity in the store.
 */
export async function makeCardAtCarrier(
  source: Pick<Client, "perform">,
  carrierOrigin: string,
  name: string,
): Promise<void> {
  const { mailboxOffers } = (await source.perform(fetchService, { origin: carrierOrigin })).result.data;
  const [offer] = mailboxOffers;
  if (offer === undefined) throw new Error(`the carrier at ${carrierOrigin} offers no mailbox`);
  const { mailbox } = (await source.perform(openInbox, { offer })).result.data;
  const actor = (await source.perform(createIdentity, { scheme: ed25519.name })).result.data.signedIdentity;
  await source.perform(makeCard, { actor, name, mailbox });
}
