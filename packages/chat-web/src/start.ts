import type { Client } from "@estoc/app";
import { fetchMailboxOffer, openInbox } from "@estoc/carrier";
import { cardSchema } from "@estoc/correspondence";
import { ed25519 } from "@estoc/identity";
import { createIdentity, signObjectSchema } from "@estoc/keyring";
import { encodeObject } from "@estoc/object";

/**
 * why: the mailbox is opened before the identity is created, so a carrier that is not reached or that does
 * not open one leaves no identity in the store.
 */
export async function makeCardAtCarrier(
  source: Pick<Client, "perform" | "writeRoot">,
  carrierOrigin: string,
  name: string,
): Promise<void> {
  const fetchedOffer = (await source.perform(fetchMailboxOffer, { origin: carrierOrigin })).result;
  const offer = await fetchedOffer.readLinkedBlob(fetchedOffer.data.mailboxOffer.link);
  const openedInbox = (await source.perform(openInbox, { offer })).result;
  const mailbox = await openedInbox.readLinkedBlob(openedInbox.data.mailbox.link);
  const createdIdentity = (await source.perform(createIdentity, { scheme: ed25519.name })).result;
  const identity = await createdIdentity.readLinkedBlob(createdIdentity.data.identity.link);
  const card = encodeObject(cardSchema, { name, mailbox, at: Date.now() });
  await source.writeRoot(encodeObject(signObjectSchema, { identity, object: card }));
}
