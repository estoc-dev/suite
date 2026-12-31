import { type signatureSchema, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { type DataObject, encodeObject, type TaggedObject } from "@estoc/object";
import type { Actor } from "@estoc/people";
import { link, schema, type UnixMilliseconds } from "@estoc/schema";
import { type ActionAnswer, actionOver, type Reading, writtenObjectsOf } from "@estoc/task";
import { messageSchema } from "./message.ts";
import { encodeMessageDispatch } from "./message-dispatch.ts";

const writtenMessageSchema = schema("Written Message", { message: link<DataObject<typeof signatureSchema>>() });

export async function writeMessageAs(
  actor: Actor,
  to: TaggedObject,
  body: TaggedObject,
  reading: Reading,
  at: UnixMilliseconds,
): Promise<ActionAnswer<typeof writtenMessageSchema>> {
  const signature = await actor.sign(encodeObject(messageSchema, { to, body, at }), reading);
  const dispatch = await encodeMessageDispatch(signature.object, to.link, actor.identifier, reading, at);
  return { result: { message: signature.object }, roots: [...writtenObjectsOf([signature.object], at), dispatch] };
}

/**
 * - why: the message is recorded together with a Dispatch of it, so a message that the store holds as written
 *   is one that it holds as to be sent.
 * - must: the function table of the queryable holds the `peopleFunctions` of `@estoc/people`.
 */
export const writeMessage = actionOver(
  schema("Write Message", {
    actor: link<DataObject<typeof signedIdentitySchema>>(),
    to: link(),
    body: link<TaggedObject>(),
  }),
  writtenMessageSchema,
  async (request, reading, clock) => {
    const { actor, to, body } = request.data;
    return writeMessageAs(
      await actorFor(await request.readLinkedObject(actor.link), reading),
      await request.readLinkedObject(to.link),
      await request.readLinkedObject(body.link),
      reading,
      clock(),
    );
  },
).taking("actor", signedIdentitySchema);
