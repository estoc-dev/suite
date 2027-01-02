import { identitySchema, type signatureSchema } from "@estoc/identity";
import type { DataObject } from "@estoc/object";
import { verifiedSignaturesOf } from "@estoc/people";
import { heldBlobs, type RowQuery } from "@estoc/query";
import { link, schema, unixMilliseconds } from "@estoc/schema";
import { messageSchema } from "./message.ts";

const signedMessageSchema = schema("Signed Message", {
  from: link<DataObject<typeof identitySchema>>(),
  message: link<DataObject<typeof signatureSchema>>(),
  to: link<DataObject<typeof identitySchema>>(),
  body: link(),
  at: unixMilliseconds(),
});

const messagesOfSigners = verifiedSignaturesOf(messageSchema, heldBlobs)
  .rowsJoinedAt("object", heldBlobs.rowsOf(messageSchema))
  .rowsTaking(signedMessageSchema, (taking) => [
    taking.fieldAt("from", "left", "identity"),
    taking.fieldAt("message", "left", "signature"),
    taking.fieldAt("to", "right", "to"),
    taking.fieldAt("body", "right", "body"),
    taking.fieldAt("at", "right", "at"),
  ]);

/**
 * - why: a Message that another store made may link to anything under `to`, so the messages are those that are joined to
 *   an object of the Identity schema there. The key of that Identity is not read, as a row only names whom the message
 *   is to, whose key may be in a scheme that this program does not read.
 * - must: a row says who signed a message and not that the signer is a contact, nor that the message is to an identity
 *   of this store; what reads the rows checks each where it matters.
 */
export const messages: RowQuery<typeof signedMessageSchema> = messagesOfSigners
  .rowsJoinedAt("to", heldBlobs.rowsOf(identitySchema))
  .collectionLinkedAt("left", messagesOfSigners.memberType);
