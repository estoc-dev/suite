import { type SignatureData, type SignedIdentityData, signatureSchema, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { type Options, Post } from "@estoc/mailbox";
import { type EncodedObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import { WriteMessageTask } from "./write-message-task.ts";

export const sendMessage = actionOver(
  schema("Send Message", {
    actor: link<EncodedObject<SignedIdentityData>>(),
    card: link<EncodedObject<SignatureData>>(),
    body: link(),
  }),
  schema("Sent Message", { message: link<EncodedObject<SignatureData>>(), outbound: link<EncodedObject>() }),
  async ({ actor, card, body }, tasks, environment: Options) => {
    const signingActor = await actorFor(actor.link, await tasks.reading());
    const { message, mailbox } = await tasks.run(new WriteMessageTask(signingActor, card.link, body.link));
    const outbox = await new Post(tasks, environment).outbox(mailbox);
    const outbound = await outbox.send(message.link);
    return { message: new LinkValue(message.link), outbound: new LinkValue(outbound.link) };
  },
)
  .taking("actor", signedIdentitySchema)
  .taking("card", signatureSchema);
