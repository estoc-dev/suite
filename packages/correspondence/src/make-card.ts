import { type signatureSchema, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { mailboxSchema } from "@estoc/mailbox";
import { DataObject, encodeObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver, writtenObjectsOf } from "@estoc/task";
import { cardSchema } from "./card.ts";

export const makeCard = actionOver(
  schema("Make Card", {
    actor: link<DataObject<typeof signedIdentitySchema>>(),
    name: string(),
    mailbox: link<DataObject<typeof mailboxSchema>>(),
  }),
  schema("Made Card", { card: link<DataObject<typeof signatureSchema>>() }),
  async (request, reading, clock) => {
    const { actor, name, mailbox } = request.data;
    const signingActor = await actorFor(await request.readLinkedObject(actor.link), reading);
    const at = clock();
    const card = encodeObject(cardSchema, {
      name,
      mailbox: new DataObject(await request.readLinkedObject(mailbox.link), mailboxSchema),
      at,
    });
    const signature = await signingActor.sign(card, reading);
    return { result: { card: signature.object }, roots: writtenObjectsOf([signature.object], at) };
  },
)
  .taking("actor", signedIdentitySchema)
  .taking("mailbox", mailboxSchema);
