import {
  heldBlobs,
  type Index,
  indexOver,
  linkedBlob,
  memberObjectOf,
  NamedFunction,
  readGroupOfRows,
} from "@estoc/collection";
import type { SignatureData } from "@estoc/identity";
import { outboundSchema, recordedOutbounds } from "@estoc/mailbox";
import { type EncodedObject, readObjectNaming } from "@estoc/object";
import { signaturesHonoredAsOfArrivalAmong, verifiedSignaturesOf } from "@estoc/people";
import { boolean, type DataOf, link, schema, unixMilliseconds } from "@estoc/schema";
import { messageSchema } from "./message.ts";

const messageOfSignerFields = {
  from: link(),
  message: link<EncodedObject<SignatureData>>(),
  to: link(),
  body: link(),
  at: unixMilliseconds(),
};

const messageOfSignerSchema = schema("Message Of Signer", messageOfSignerFields);

const signedMessageSchema = schema("Signed Message", { ...messageOfSignerFields, hasOutbound: boolean() });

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

const messagesOfSigners = honoredMessages.rowsTaking(messageOfSignerSchema, {
  from: honoredMessage.field("identifier"),
  message: honoredMessage.field("signature"),
  to: honoredMessage.field("to"),
  body: honoredMessage.field("body"),
  at: honoredMessage.field("at"),
});

const rowOfMessageSchema = schema("Row Of Message", { message: link(), row: link() });

const messageOfSigner = memberObjectOf(messageOfSignerSchema);
const outbound = memberObjectOf(outboundSchema);

const rowsOfMessages = messagesOfSigners
  .rowsTaking(rowOfMessageSchema, { message: messageOfSigner.field("message"), row: messageOfSigner.link })
  .union(recordedOutbounds.rowsTaking(rowOfMessageSchema, { message: outbound.field("bundle"), row: outbound.link }));

export const signedMessageOfMessage = new NamedFunction(
  "7dd8b766-ecd8-49d0-9300-1102e972fe63",
  "a signed message, with whether an Outbound of that message is recorded",
  signedMessageSchema,
  async function* ({ link }, reader) {
    const messagesOfSigner: DataOf<typeof messageOfSignerSchema>[] = [];
    let hasOutbound = false;
    for (const { data } of (await readGroupOfRows(reader, link, rowOfMessageSchema)).rows) {
      const messageOfSigner = await readObjectNaming(reader, data.row.link, messageOfSignerSchema);
      if (messageOfSigner !== undefined) messagesOfSigner.push(messageOfSigner.data);
      if ((await readObjectNaming(reader, data.row.link, outboundSchema)) !== undefined) hasOutbound = true;
    }
    for (const row of messagesOfSigner) yield { ...row, hasOutbound };
  },
);

/**
 * - why: by the signatures honored as of when each came and not by the ones honored now, so a message
 *   that came before its identity took out the key that signed it stays listed.
 * - must: a row says who signed a message and not that the signer is a contact, nor that the message
 *   is to an identity of this store, nor which mailbox an Outbound of it names; what reads the rows
 *   checks each where it matters.
 * - must: the function table of a collection queryable that reads this index holds `correspondenceFunctions`, the
 *   `peopleFunctions` of `@estoc/people` and the `arrivalFunctions` of `@estoc/task`.
 */
export const messages: Index<SignedMessageData> = indexOver(
  rowsOfMessages.groupedBy("message"),
  signedMessageOfMessage,
);
