import { heldBlobs, type UniformCollection } from "@estoc/collection";
import type { SignatureData } from "@estoc/identity";
import { recordedOutbounds } from "@estoc/mailbox";
import type { EncodedObject } from "@estoc/object";
import { signaturesHonoredAsOfArrivalAmong, verifiedSignaturesOf } from "@estoc/people";
import { type DataOf, link, optional, schema, unixMilliseconds } from "@estoc/schema";
import { messageSchema } from "./message.ts";

const messageOfSignerFields = {
  from: link(),
  message: link<EncodedObject<SignatureData>>(),
  to: link(),
  body: link(),
  at: unixMilliseconds(),
};

const messageOfSignerSchema = schema("Message Of Signer", messageOfSignerFields);

/**
 * why: `outboundBundle` is the bundle that an Outbound of the message names and not the Outbound or
 * when it was recorded, as every Outbound of one message names the same bundle. So a message is one
 * row however many of them the store records, and holds nothing there where it records none.
 */
const signedMessageSchema = schema("Signed Message", { ...messageOfSignerFields, outboundBundle: optional(link()) });

export type SignedMessageData = DataOf<typeof signedMessageSchema>;

const honoredMessages = signaturesHonoredAsOfArrivalAmong(verifiedSignaturesOf(messageSchema, heldBlobs)).rowsJoinedAt(
  "object",
  heldBlobs.rowsOf(messageSchema),
);

const messagesOfSigners = honoredMessages
  .rowsTaking(messageOfSignerSchema)
  .fieldAt("from", "left", "identifier")
  .fieldAt("message", "left", "signature")
  .fieldAt("to", "right", "to")
  .fieldAt("body", "right", "body")
  .fieldAt("at", "right", "at")
  .rows();

/**
 * - why: by the signatures honored as of when each came and not by the ones honored now, so a message
 *   that came before its identity took out the key that signed it stays listed.
 * - must: a row says who signed a message and not that the signer is a contact, nor that the message
 *   is to an identity of this store, nor which mailbox an Outbound of it names; what reads the rows
 *   checks each where it matters.
 * - must: the function table of a collection queryable that reads these rows holds the `peopleFunctions`
 *   of `@estoc/people`.
 */
export const messages: UniformCollection<SignedMessageData> = messagesOfSigners
  .rowsJoinedIfAnyWhere(recordedOutbounds)
  .same("message", "bundle")
  .rows()
  .rowsTaking(signedMessageSchema)
  .fieldAt("from", "left", "from")
  .fieldAt("message", "left", "message")
  .fieldAt("to", "left", "to")
  .fieldAt("body", "left", "body")
  .fieldAt("at", "left", "at")
  .fieldAt("outboundBundle", "right", "bundle")
  .rows();
