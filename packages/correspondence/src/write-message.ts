import { type SignatureData, type SignedIdentityData, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { type EncodedObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { WriteMessageTask } from "./write-message-task.ts";

/**
 * - why: the message is written here and not sent. One action that also sent it and failed over the
 *   sending would have written a message and given no link to it; `sendMessage` takes what this gives.
 * - must: the function table of the collection queryable holds `correspondenceFunctions`, the `peopleFunctions` of
 *   `@estoc/people` and the `arrivalFunctions` of `@estoc/task`.
 */
export const writeMessage = actionOver(
  schema("Write Message", {
    actor: link<EncodedObject<SignedIdentityData>>(),
    to: link(),
    body: link(),
  }),
  schema("Written Message", { message: link<EncodedObject<SignatureData>>() }),
  async ({ actor, to, body }, tasks) => {
    const signingActor = await actorFor(actor.link, await tasks.reading());
    const message = await tasks.run(new WriteMessageTask(signingActor, to.link, body.link));
    return { message: new LinkValue(message.link) };
  },
).taking("actor", signedIdentitySchema);
