import { identitySchema, type signatureSchema } from "@estoc/identity";
import { recordedOutbounds } from "@estoc/mailbox";
import type { DataObject } from "@estoc/object";
import { verifiedSignaturesOf } from "@estoc/people";
import { heldBlobs, type RowQuery } from "@estoc/query";
import { link, optional, schema, unixMilliseconds } from "@estoc/schema";
import { messageSchema } from "./message.ts";

const messageOfSignerFields = {
  from: link<DataObject<typeof identitySchema>>(),
  message: link<DataObject<typeof signatureSchema>>(),
  to: link<DataObject<typeof identitySchema>>(),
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

const messagesOfSigners = verifiedSignaturesOf(messageSchema, heldBlobs)
  .rowsJoinedAt("object", heldBlobs.rowsOf(messageSchema))
  .rowsTaking(messageOfSignerSchema, (taking) => [
    taking.fieldAt("from", "left", "identity"),
    taking.fieldAt("message", "left", "signature"),
    taking.fieldAt("to", "right", "to"),
    taking.fieldAt("body", "right", "body"),
    taking.fieldAt("at", "right", "at"),
  ]);

const messagesToIdentities = messagesOfSigners
  .rowsJoinedAt("to", heldBlobs.rowsOf(identitySchema))
  .collectionLinkedAt("left", messagesOfSigners.memberType);

/**
 * - why: a Message that another store made may link to anything under `to`, so the messages are those that
 *   are joined to an Identity there, which leaves out a Message that links to something else.
 * - must: a row says who signed a message and not that the signer is a contact, nor that the message
 *   is to an identity of this store, nor which mailbox an Outbound of it names; what reads the rows
 *   checks each where it matters.
 * - must: the function table of a queryable that reads these rows holds the `peopleFunctions`
 *   of `@estoc/people`.
 */
export const messages: RowQuery<typeof signedMessageSchema> = messagesToIdentities
  .rowsLeftJoinedWhere(recordedOutbounds, (sides) => [sides.same("message", "bundle")])
  .rowsTaking(signedMessageSchema, (taking) => [
    taking.fieldAt("from", "left", "from"),
    taking.fieldAt("message", "left", "message"),
    taking.fieldAt("to", "left", "to"),
    taking.fieldAt("body", "left", "body"),
    taking.fieldAt("at", "left", "at"),
    taking.fieldAt("outboundBundle", "right", "bundle"),
  ]);
