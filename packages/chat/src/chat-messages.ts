import { contacts, messages } from "@estoc/correspondence";
import type { SignatureData } from "@estoc/identity";
import { type EncodedObject, readObjectNaming, type ValueMap } from "@estoc/object";
import { boolean, type DataOf, link, schema, string, unixMilliseconds } from "@estoc/schema";
import { type Index, indexOver, linkedBlob, memberObjectOf, NamedFunction, readGroupOfRows } from "@estoc/store";
import { textSchema } from "./text.ts";

const signedTextFields = {
  from: link(),
  message: link<EncodedObject<SignatureData>>(),
  to: link(),
  at: unixMilliseconds(),
  text: string(),
};

const signedTextSchema = schema("Signed Text", signedTextFields);

type SignedTextData = DataOf<typeof signedTextSchema>;

const chatMessageSchema = schema("Chat Message", { ...signedTextFields, isFromContact: boolean() });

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

const rowOfSignerSchema = schema("Row Of Signer", { signer: link(), row: link() });

const signedText = memberObjectOf(signedTextSchema);
const contact = memberObjectOf(contacts.rowSchema);

const rowsOfSigners = signedTexts
  .rowsTaking(rowOfSignerSchema, { signer: signedText.field("from"), row: signedText.link })
  .union(contacts.rowsTaking(rowOfSignerSchema, { signer: contact.field("identifier"), row: contact.link }));

const chatMessagesOfSigner = new NamedFunction(
  "f6f82028-7991-480c-81ab-08fe523e9731",
  "the texts that one signed, with whether a contact is of that signer",
  chatMessageSchema,
  async function* ({ link }, reader) {
    const { rows } = await readGroupOfRows(reader, link, rowOfSignerSchema);
    const textsOfSigner: SignedTextData[] = [];
    let isFromContact = false;
    for (const { data } of rows) {
      const textOfSigner = await readObjectNaming(reader, data.row.link, signedTextSchema);
      if (textOfSigner !== undefined) textsOfSigner.push(textOfSigner.data);
      if ((await readObjectNaming(reader, data.row.link, contacts.rowSchema)) !== undefined) isFromContact = true;
    }
    for (const textOfSigner of textsOfSigner) yield { ...textOfSigner, isFromContact };
  },
);

/** must: the function table of a store that reads the indexes made here holds each of these. */
export const chatFunctions: readonly NamedFunction<ValueMap>[] = [chatMessagesOfSigner];

/**
 * - must: a row says who signed a message and whether a contact of the store is of that signer. It
 *   does not say that the message is to an identity of this store, nor that this store wrote it;
 *   what reads the rows checks `from` and `to` against the identity it acts as.
 * - must: the function table of a store that reads this index holds `chatFunctions`, the
 *   `peopleFunctions` of `@estoc/people` and the `arrivalFunctions` of `@estoc/store`.
 */
export const chatMessages: Index<ChatMessageData> = indexOver(rowsOfSigners.groupedBy("signer"), chatMessagesOfSigner);
