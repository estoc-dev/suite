import { type signatureSchema, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { type DataObject, Reference, type TaggedObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { WriteMessageTask } from "./write-message-task.ts";

/**
 * - why: the message is written here and not sent. One action that also sent it and failed over the
 *   sending would have written a message and given no link to it; `sendMessage` takes what this gives.
 * - must: the function table of the queryable holds the `peopleFunctions` of `@estoc/people`.
 */
export const writeMessage = actionOver(
  schema("Write Message", {
    actor: link<DataObject<typeof signedIdentitySchema>>(),
    to: link(),
    body: link<TaggedObject>(),
  }),
  schema("Written Message", { message: link<DataObject<typeof signatureSchema>>() }),
  async ({ actor, to, body }, tasks) => {
    const reading = await tasks.reading();
    const signingActor = await actorFor(actor.link, reading);
    const message = await tasks.run(new WriteMessageTask(signingActor, to.link, await reading.readObject(body.link)));
    return { message: Reference.fromBlob(message.object) };
  },
).taking("actor", signedIdentitySchema);
