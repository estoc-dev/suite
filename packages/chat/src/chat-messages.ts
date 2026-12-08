import { linkedBlob, memberObjectOf, type UniformCollection } from "@estoc/collection";
import { messages } from "@estoc/correspondence";
import type { SignatureData } from "@estoc/identity";
import type { EncodedObject } from "@estoc/object";
import { boolean, type DataOf, link, schema, string, unixMilliseconds } from "@estoc/schema";
import { textSchema } from "./text.ts";

const chatMessageSchema = schema("Chat Message", {
  from: link(),
  message: link<EncodedObject<SignatureData>>(),
  to: link(),
  at: unixMilliseconds(),
  text: string(),
  hasOutbound: boolean(),
});

export type ChatMessageData = DataOf<typeof chatMessageSchema>;

const text = memberObjectOf(textSchema);

const messagesOfTexts = messages.rowsJoinedAt("body", linkedBlob.rowsTaking(textSchema, { text: text.field("text") }));

const messageOfText = memberObjectOf(messagesOfTexts.rowSchema);

/**
 * - must: what shows the rows as the conversations of an identity checks `from` and `to` against that
 *   identity.
 * - must: the function table of a collection queryable that reads these rows holds the `correspondenceFunctions` of
 *   `@estoc/correspondence`, the `peopleFunctions` of `@estoc/people` and the `arrivalFunctions` of
 *   `@estoc/task`.
 */
export const chatMessages: UniformCollection<ChatMessageData> = messagesOfTexts.rowsTaking(chatMessageSchema, {
  from: messageOfText.field("from"),
  message: messageOfText.field("message"),
  to: messageOfText.field("to"),
  at: messageOfText.field("at"),
  text: messageOfText.field("text"),
  hasOutbound: messageOfText.field("hasOutbound"),
});
