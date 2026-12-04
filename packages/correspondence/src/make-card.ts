import { type SignedIdentityData, signedIdentitySchema } from "@estoc/identity";
import { type MailboxData, mailboxSchema } from "@estoc/mailbox";
import { type EncodedObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import type { CardData } from "./card.ts";
import { MakeCardTask } from "./make-card-task.ts";

export const makeCard = actionOver(
  schema("Make Card", {
    signedIdentity: link<EncodedObject<SignedIdentityData>>(),
    mailbox: link<EncodedObject<MailboxData>>(),
  }),
  schema("Made Card", { card: link<EncodedObject<CardData>>() }),
  async ({ signedIdentity, mailbox }, tasks) => {
    const card = await tasks.run(new MakeCardTask(signedIdentity.link, mailbox.link));
    return { card: new LinkValue(card.link) };
  },
)
  .taking("signedIdentity", signedIdentitySchema)
  .taking("mailbox", mailboxSchema);
