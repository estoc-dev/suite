import type { Client } from "@estoc/app";
import { fetchMailboxOffer, openInbox } from "@estoc/carrier";
import { makeCard } from "@estoc/correspondence";
import { ed25519 } from "@estoc/identity";
import { generateKey } from "@estoc/keyring";

/**
 * why: the mailbox is opened before the key is generated, so a carrier that is not reached or that does
 * not open one leaves no key in the store.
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
  const generated = (await source.perform(generateKey, { scheme: ed25519.name })).result;
  const actor = await generated.readLinkedBlob(generated.data.key.link);
  await source.perform(makeCard, { actor, name, mailbox });
}
