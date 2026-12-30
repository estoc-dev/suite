import type { signatureSchema } from "@estoc/identity";
import { undeliveredDispatches } from "@estoc/mailbox";
import type { DataObject } from "@estoc/object";
import { signaturesHonoredAsOfArrivalAmong, verifiedSignaturesOf } from "@estoc/people";
import { heldBlobs, type RowQuery } from "@estoc/query";
import { link, optional, schema, unixMilliseconds } from "@estoc/schema";
import { messageSchema } from "./message.ts";

const messageOfSignerFields = {
  from: link(),
  message: link<DataObject<typeof signatureSchema>>(),
  to: link(),
  body: link(),
  at: unixMilliseconds(),
};

const messageOfSignerSchema = schema("Message Of Signer", messageOfSignerFields);

/**
 * why: `undeliveredBundle` is the bundle that an undelivered Dispatch of the message names and not the
 * Dispatch, as every Dispatch of one message names the same bundle. So a message is one row however many
 * of its Dispatches the store records no Outbound of, and holds nothing there where it records one of each.
 */
const signedMessageSchema = schema("Signed Message", { ...messageOfSignerFields, undeliveredBundle: optional(link()) });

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
 *   is to an identity of this store, nor which mailbox a Dispatch of it names; what reads the rows
 *   checks each where it matters.
 * - must: the function table of a queryable that reads these rows holds the `peopleFunctions`
 *   of `@estoc/people`.
 */
export const messages: RowQuery<typeof signedMessageSchema> = messagesOfSigners
  .rowsLeftJoinedWhere(undeliveredDispatches, (sides) => [sides.same("message", "bundle")])
  .rowsTaking(signedMessageSchema, (taking) => [
    taking.fieldAt("from", "left", "from"),
    taking.fieldAt("message", "left", "message"),
    taking.fieldAt("to", "left", "to"),
    taking.fieldAt("body", "left", "body"),
    taking.fieldAt("at", "left", "at"),
    taking.fieldAt("undeliveredBundle", "right", "bundle"),
  ]);
