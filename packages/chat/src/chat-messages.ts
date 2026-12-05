import { contacts, messages } from "@estoc/correspondence";
import type { SignatureData } from "@estoc/identity";
import { outboundSchema, recordedOutbounds } from "@estoc/mailbox";
import {
  type EncodedObject,
  type Link,
  type Reader,
  readObjectNaming,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import { boolean, type DataOf, link, schema, string, unixMilliseconds } from "@estoc/schema";
import {
  type Index,
  indexOver,
  type LinkedRow,
  linkedBlob,
  memberObjectOf,
  NamedFunction,
  readGroupOfRows,
  type UniformCollection,
} from "@estoc/store";
import { textSchema } from "./text.ts";

const signedTextFields = {
  from: link(),
  message: link<EncodedObject<SignatureData>>(),
  to: link(),
  at: unixMilliseconds(),
  text: string(),
};

const signedTextSchema = schema("Signed Text", signedTextFields);

const textOfSignerFields = { ...signedTextFields, isFromContact: boolean() };

const textOfSignerSchema = schema("Text Of Signer", textOfSignerFields);

const chatMessageSchema = schema("Chat Message", { ...textOfSignerFields, hasOutbound: boolean() });

export type ChatMessageData = DataOf<typeof chatMessageSchema>;

const text = memberObjectOf(textSchema);

const messagesOfTexts = messages.rowsJoinedAt("body", linkedBlob.rowsTaking(textSchema, { text: text.field("text") }));

const messageOfText = memberObjectOf(messagesOfTexts.rowSchema);

const signedTexts = messagesOfTexts.rowsTaking(signedTextSchema, {
  from: messageOfText.field("from"),
  message: messageOfText.field("message"),
  to: messageOfText.field("to"),
  at: messageOfText.field("at"),
  text: messageOfText.field("text"),
});

const keyedRowSchema = schema("Keyed Row", { key: link(), row: link() });

function rowsKeyedAt<N extends string>(rows: UniformCollection<LinkedRow<N>>, field: N) {
  const row = memberObjectOf(rows.rowSchema);
  return rows.rowsTaking(keyedRowSchema, { key: row.field(field), row: row.link });
}

async function readGroupOfKeyedRows<F extends ValueMap, G extends ValueMap>(
  reader: Reader,
  group: Link<unknown>,
  rowSchema: Schema<F>,
  otherSchema: Schema<G>,
): Promise<{ readonly rows: readonly F[]; readonly holdsOther: boolean }> {
  const rows: F[] = [];
  let holdsOther = false;
  for (const { data } of (await readGroupOfRows(reader, group, keyedRowSchema)).rows) {
    const row = await readObjectNaming(reader, data.row.link, rowSchema);
    if (row !== undefined) rows.push(row.data);
    if ((await readObjectNaming(reader, data.row.link, otherSchema)) !== undefined) holdsOther = true;
  }
  return { rows, holdsOther };
}

const textsOfSigner = new NamedFunction(
  "6f1f9dd3-d134-477b-bff7-6242ad2c99c1",
  "the texts that one signed, with whether a contact is of that signer",
  textOfSignerSchema,
  async function* ({ link }, reader) {
    const { rows, holdsOther } = await readGroupOfKeyedRows(reader, link, signedTextSchema, contacts.rowSchema);
    for (const row of rows) yield { ...row, isFromContact: holdsOther };
  },
);

const textsOfSigners = indexOver(
  rowsKeyedAt(signedTexts, "from").union(rowsKeyedAt(contacts, "identifier")).groupedBy("key"),
  textsOfSigner,
);

const chatMessageOfMessage = new NamedFunction(
  "941f6c1f-8cea-424f-8550-0fff30253451",
  "the text of a message, with whether an Outbound of that message is recorded",
  chatMessageSchema,
  async function* ({ link }, reader) {
    const { rows, holdsOther } = await readGroupOfKeyedRows(reader, link, textOfSignerSchema, outboundSchema);
    for (const row of rows) yield { ...row, hasOutbound: holdsOther };
  },
);

/** must: the function table of a store that reads the indexes made here holds each of these. */
export const chatFunctions: readonly NamedFunction<ValueMap>[] = [textsOfSigner, chatMessageOfMessage];

/**
 * - must: a row says who signed a message, whether a contact of the store is of that signer, and
 *   whether the store records an Outbound of the message, to whichever mailbox. It does not say that
 *   the message is to an identity of this store, nor that this store wrote it; what reads the rows
 *   checks `from` and `to` against the identity it acts as.
 * - must: the function table of a store that reads this index holds `chatFunctions`, the
 *   `peopleFunctions` of `@estoc/people` and the `arrivalFunctions` of `@estoc/store`.
 */
export const chatMessages: Index<ChatMessageData> = indexOver(
  rowsKeyedAt(textsOfSigners, "message").union(rowsKeyedAt(recordedOutbounds, "bundle")).groupedBy("key"),
  chatMessageOfMessage,
);
