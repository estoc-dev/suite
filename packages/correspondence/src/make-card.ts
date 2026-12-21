import { type signatureSchema, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { mailboxSchema } from "@estoc/mailbox";
import { type DataObject, Reference } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { MakeCardTask } from "./make-card-task.ts";

export const makeCard = actionOver(
  schema("Make Card", {
    actor: link<DataObject<typeof signedIdentitySchema>>(),
    name: string(),
    mailbox: link<DataObject<typeof mailboxSchema>>(),
  }),
  schema("Made Card", { card: link<DataObject<typeof signatureSchema>>() }),
  async ({ actor, name, mailbox }, tasks) => {
    const signingActor = await actorFor(actor.link, await tasks.reading());
    const card = await tasks.run(new MakeCardTask(signingActor, name, mailbox.link));
    return { card: Reference.fromBlob(card.object) };
  },
)
  .taking("actor", signedIdentitySchema)
  .taking("mailbox", mailboxSchema);
