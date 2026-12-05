import { writeMessage } from "@estoc/correspondence";
import { type SignatureData, type SignedIdentityData, signatureSchema, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { type EncodedObject, LinkValue } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import { WriteTextMessageTask } from "./write-text-message-task.ts";

/**
 * why: the result is that of the `writeMessage` of `@estoc/correspondence`, as the message is written
 * here and not sent, and the `send` of `@estoc/mailbox` takes what this gives as its `root` and
 * `mailbox`.
 */
export const writeTextMessage = actionOver(
  schema("Write Text Message", {
    actor: link<EncodedObject<SignedIdentityData>>(),
    card: link<EncodedObject<SignatureData>>(),
    text: string(),
  }),
  writeMessage.resultSchema,
  async ({ actor, card, text }, tasks) => {
    const signingActor = await actorFor(actor.link, await tasks.reading());
    const { message, mailbox } = await tasks.run(new WriteTextMessageTask(signingActor, card.link, text));
    return { message: new LinkValue(message.link), mailbox: new LinkValue(mailbox) };
  },
)
  .taking("actor", signedIdentitySchema)
  .taking("card", signatureSchema);
