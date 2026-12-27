import type { Client } from "@estoc/app";
import { fetchMailboxOffer, openInbox } from "@estoc/carrier";
import { makeCard } from "@estoc/correspondence";
import { ed25519 } from "@estoc/identity";
import { createIdentity } from "@estoc/keyring";

/**
 * why: the mailbox is opened before the identity is created, so a carrier that is not reached or that does
 * not open one leaves no identity in the store.
 */
export async function makeCardAtCarrier(
  source: Pick<Client, "perform">,
  carrierOrigin: string,
  name: string,
): Promise<void> {
  const fetched = (await source.perform(fetchMailboxOffer, { origin: carrierOrigin })).result;
  const offer = await fetched.readLinkedBlob(fetched.data.mailboxOffer.link);
  const opened = (await source.perform(openInbox, { offer })).result;
  const mailbox = await opened.readLinkedBlob(opened.data.mailbox.link);
  const created = (await source.perform(createIdentity, { scheme: ed25519.name })).result;
  const actor = await created.readLinkedBlob(created.data.signedIdentity.link);
  await source.perform(makeCard, { actor, name, mailbox });
}
