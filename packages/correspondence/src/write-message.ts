import { identityKit, type SignedIdentity, type signatureSchema, signedIdentitySchema } from "@estoc/identity";
import { signerFor } from "@estoc/keyring";
import { type DataObject, encodeObject, type TaggedObject } from "@estoc/object";
import { link, schema, type UnixMilliseconds } from "@estoc/schema";
import { type ActionAnswer, actionOver, type Reading, writtenObjectsOf } from "@estoc/task";
import { readLatestCardGivenBy } from "./latest-card.ts";
import { messageSchema } from "./message.ts";

const writtenMessageSchema = schema("Written Message", { message: link<DataObject<typeof signatureSchema>>() });

export async function writeMessageAs(
  actor: SignedIdentity,
  to: TaggedObject,
  body: TaggedObject,
  reading: Reading,
  at: UnixMilliseconds,
): Promise<ActionAnswer<typeof writtenMessageSchema>> {
  const signer = await signerFor(actor.identity.root.link, reading);
  // why: a message is written only to one whose card the store recorded or the signer was given, though
  // the card is read again each time the message is sent.
  await readLatestCardGivenBy(to.link, actor.identity.identifier, reading);
  const signature = await identityKit.signatures.sign(encodeObject(messageSchema, { to, body, at }), signer, actor);
  return { result: { message: signature.object }, roots: writtenObjectsOf([signature.object], at) };
}

/**
 * why: the message is written here and sent by `sendMessage`, so the store holds one whose sending
 * fails, and what is sent again is that same message.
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
      await identityKit.signedIdentities.read(await request.readLinkedObject(actor.link)),
      await request.readLinkedObject(to.link),
      await request.readLinkedObject(body.link),
      reading,
      clock(),
    );
  },
).taking("actor", signedIdentitySchema);
