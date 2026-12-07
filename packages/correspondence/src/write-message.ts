import { type SignatureData, type SignedIdentityData, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import type { MailboxData } from "@estoc/mailbox";
import { type EncodedObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import { WriteMessageTask } from "./write-message-task.ts";

/**
 * why: the message is written here and not sent. One action that also sent it and failed over the
 * sending would have written a message and given no link to it; the `send` of `@estoc/mailbox` takes
 * what this gives as its `root` and `mailbox`.
 */
export const writeMessage = actionOver(
  schema("Write Message", {
    actor: link<EncodedObject<SignedIdentityData>>(),
    to: link(),
    body: link(),
  }),
  schema("Written Message", {
    message: link<EncodedObject<SignatureData>>(),
    mailbox: link<EncodedObject<MailboxData>>(),
  }),
  async ({ actor, to, body }, tasks) => {
    const signingActor = await actorFor(actor.link, await tasks.reading());
    const { message, mailbox } = await tasks.run(new WriteMessageTask(signingActor, to.link, body.link));
    return { message: new LinkValue(message.link), mailbox: new LinkValue(mailbox) };
  },
).taking("actor", signedIdentitySchema);
