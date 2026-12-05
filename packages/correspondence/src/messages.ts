import type { SignatureData } from "@estoc/identity";
import type { EncodedObject } from "@estoc/object";
import { signaturesHonoredAsOfArrivalAmong, verifiedSignaturesOf } from "@estoc/people";
import { type DataOf, link, schema, unixMilliseconds } from "@estoc/schema";
import { heldBlobs, linkedBlob, memberObjectOf } from "@estoc/store";
import { messageSchema } from "./message.ts";

const signedMessageSchema = schema("Signed Message", {
  from: link(),
  message: link<EncodedObject<SignatureData>>(),
  to: link(),
  body: link(),
  at: unixMilliseconds(),
});

export type SignedMessageData = DataOf<typeof signedMessageSchema>;

const message = memberObjectOf(messageSchema);

const honoredMessages = signaturesHonoredAsOfArrivalAmong(verifiedSignaturesOf(messageSchema, heldBlobs)).rowsJoinedAt(
  "object",
  linkedBlob.rowsTaking(messageSchema, {
    to: message.field("to"),
    body: message.field("body"),
    at: message.field("at"),
  }),
);

const honoredMessage = memberObjectOf(honoredMessages.rowSchema);

/**
 * - why: by the signatures honored as of when each came and not by the ones honored now, so a message
 *   that came before its identity took out the key that signed it stays listed.
 * - must: a row says who signed a message and not that the signer is a contact, nor that the message
 *   is to an identity of this store; what reads the rows checks each where it matters.
 * - must: the function table of a store that reads this index holds the `peopleFunctions` of
 *   `@estoc/people` and the `arrivalFunctions` of `@estoc/store`.
 */
export const messages = honoredMessages.rowsTaking(signedMessageSchema, {
  from: honoredMessage.field("identifier"),
  message: honoredMessage.field("signature"),
  to: honoredMessage.field("to"),
  body: honoredMessage.field("body"),
  at: honoredMessage.field("at"),
});
