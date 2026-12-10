import { heldBlobs, type UniformCollection } from "@estoc/collection";
import { messages } from "@estoc/correspondence";
import type { SignatureData } from "@estoc/identity";
import type { EncodedObject } from "@estoc/object";
import { type DataOf, link, optional, schema, string, unixMilliseconds } from "@estoc/schema";
import { textSchema } from "./text.ts";

const chatMessageSchema = schema("Chat Message", {
  from: link(),
  message: link<EncodedObject<SignatureData>>(),
  to: link(),
  at: unixMilliseconds(),
  text: string(),
  outboundBundle: optional(link()),
});

export type ChatMessageData = DataOf<typeof chatMessageSchema>;

const messagesOfTexts = messages.rowsJoinedAt("body", heldBlobs.rowsOf(textSchema));

/**
 * - must: what shows the rows as the conversations of an identity checks `from` and `to` against that
 *   identity.
 * - must: the function table of a collection queryable that reads these rows holds the `peopleFunctions` of
 *   `@estoc/people`.
 */
export const chatMessages: UniformCollection<ChatMessageData> = messagesOfTexts
  .rowsTaking(chatMessageSchema)
  .fieldAt("from", "left", "from")
  .fieldAt("message", "left", "message")
  .fieldAt("to", "left", "to")
  .fieldAt("at", "left", "at")
  .fieldAt("text", "right", "text")
  .fieldAt("outboundBundle", "left", "outboundBundle")
  .rows();
