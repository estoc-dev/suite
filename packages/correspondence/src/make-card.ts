import { type SignatureData, type SignedIdentityData, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { type MailboxData, mailboxSchema } from "@estoc/mailbox";
import { type DataObject, LinkValue } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { MakeCardTask } from "./make-card-task.ts";

export const makeCard = actionOver(
  schema("Make Card", {
    actor: link<DataObject<SignedIdentityData>>(),
    name: string(),
    mailbox: link<DataObject<MailboxData>>(),
  }),
  schema("Made Card", { card: link<DataObject<SignatureData>>() }),
  async ({ actor, name, mailbox }, tasks) => {
    const signingActor = await actorFor(actor.link, await tasks.reading());
    const card = await tasks.run(new MakeCardTask(signingActor, name, mailbox.link));
    return { card: new LinkValue(card.link) };
  },
)
  .taking("actor", signedIdentitySchema)
  .taking("mailbox", mailboxSchema);
