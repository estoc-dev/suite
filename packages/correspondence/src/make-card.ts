import { identityKit, identitySchema, type signatureSchema } from "@estoc/identity";
import { signerFor } from "@estoc/keyring";
import { mailboxSchema } from "@estoc/mailbox";
import { DataObject, encodeObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver, writtenObjectsOf } from "@estoc/task";
import { cardSchema } from "./card.ts";

export const makeCard = actionOver(
  schema("Make Card", {
    actor: link<DataObject<typeof identitySchema>>(),
    name: string(),
    mailbox: link<DataObject<typeof mailboxSchema>>(),
  }),
  schema("Made Card", { card: link<DataObject<typeof signatureSchema>>() }),
  async (request, reading, clock) => {
    const { actor, name, mailbox } = request.data;
    const { key } = await identityKit.identities.read(await request.readLinkedObject(actor.link));
    const signer = await signerFor(key.link, reading);
    const at = clock();
    const card = encodeObject(cardSchema, {
      name,
      mailbox: new DataObject(await request.readLinkedObject(mailbox.link), mailboxSchema),
      at,
    });
    const signature = await identityKit.signatures.sign(card, signer);
    return { result: { card: signature.object }, roots: writtenObjectsOf([signature.object], at) };
  },
)
  .taking("actor", identitySchema)
  .taking("mailbox", mailboxSchema);
