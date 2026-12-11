import type { SignatureData } from "@estoc/identity";
import { recordedOutbounds } from "@estoc/mailbox";
import type { EncodedObject } from "@estoc/object";
import { signaturesHonoredAsOfArrivalAmong, verifiedSignaturesOf } from "@estoc/people";
import { heldBlobs, type Rows } from "@estoc/query";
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

const messagesOfSigners = honoredMessages.rowsTaking(messageOfSignerSchema, (taking) => [
  taking.fieldAt("from", "left", "identifier"),
  taking.fieldAt("message", "left", "signature"),
  taking.fieldAt("to", "right", "to"),
  taking.fieldAt("body", "right", "body"),
  taking.fieldAt("at", "right", "at"),
]);

/**
 * - why: by the signatures honored as of when each came and not by the ones honored now, so a message
 *   that came before its identity took out the key that signed it stays listed.
 * - must: a row says who signed a message and not that the signer is a contact, nor that the message
 *   is to an identity of this store, nor which mailbox an Outbound of it names; what reads the rows
 *   checks each where it matters.
 * - must: the function table of a queryable that reads these rows holds the `peopleFunctions`
 *   of `@estoc/people`.
 */
export const messages: Rows<SignedMessageData> = messagesOfSigners
  .rowsLeftJoinedWhere(recordedOutbounds, (sides) => [sides.same("message", "bundle")])
  .rowsTaking(signedMessageSchema, (taking) => [
    taking.fieldAt("from", "left", "from"),
    taking.fieldAt("message", "left", "message"),
    taking.fieldAt("to", "left", "to"),
    taking.fieldAt("body", "left", "body"),
    taking.fieldAt("at", "left", "at"),
    taking.fieldAt("outboundBundle", "right", "bundle"),
  ]);
