import { type signatureSchema, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { encodeDispatch, mailboxSchema } from "@estoc/mailbox";
import { DataObject, encodeObject, type TaggedObject } from "@estoc/object";
import type { Actor } from "@estoc/people";
import { link, schema, type UnixMilliseconds } from "@estoc/schema";
import { type ActionAnswer, actionOver, type Reading, writtenObjectsOf } from "@estoc/task";
import { readLatestCardGivenBy } from "./latest-card.ts";
import { messageSchema } from "./message.ts";

const writtenMessageSchema = schema("Written Message", { message: link<DataObject<typeof signatureSchema>>() });

export async function writeMessageAs(
  actor: Actor,
  to: TaggedObject,
  body: TaggedObject,
  reading: Reading,
  at: UnixMilliseconds,
): Promise<ActionAnswer<typeof writtenMessageSchema>> {
  // why: the mailbox is that of the latest card as the message is written, and the Dispatch records it. So the
  // store says where the message goes, and what delivers it reads no card.
  const { mailbox } = await readLatestCardGivenBy(to.link, actor.identifier, reading);
  const signature = await actor.sign(encodeObject(messageSchema, { to, body, at }), reading);
  const dispatch = await encodeDispatch(
    signature.object,
    new DataObject(await reading.readObject(mailbox.link), mailboxSchema),
    at,
  );
  return { result: { message: signature.object }, roots: [...writtenObjectsOf([signature.object], at), dispatch] };
}

/**
 * - why: the message is not sent here. It is recorded together with a Dispatch of it, and the `deliver` of
 *   `@estoc/mailbox` sends it, so a message that the store holds as written is one that it holds as to be sent.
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
