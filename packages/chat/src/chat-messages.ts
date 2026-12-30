import { messages } from "@estoc/correspondence";
import type { signatureSchema } from "@estoc/identity";
import type { DataObject, DataOf } from "@estoc/object";
import { heldBlobs, type RowQuery } from "@estoc/query";
import { link, optional, schema, string, unixMilliseconds } from "@estoc/schema";
import { textSchema } from "./text.ts";

const chatMessageSchema = schema("Chat Message", {
  from: link(),
  message: link<DataObject<typeof signatureSchema>>(),
  to: link(),
  at: unixMilliseconds(),
  text: string(),
  undeliveredBundle: optional(link()),
});

export type ChatMessageData = DataOf<typeof chatMessageSchema>;

const messagesOfTexts = messages.rowsJoinedAt("body", heldBlobs.rowsOf(textSchema));

/**
 * - must: what shows the rows as the conversations of an identity checks `from` and `to` against that
 *   identity.
 * - must: the function table of a queryable that reads these rows holds the `peopleFunctions` of
 *   `@estoc/people`.
 */
export const chatMessages: RowQuery<typeof chatMessageSchema> = messagesOfTexts.rowsTaking(
  chatMessageSchema,
  (taking) => [
    taking.fieldAt("from", "left", "from"),
    taking.fieldAt("message", "left", "message"),
    taking.fieldAt("to", "left", "to"),
    taking.fieldAt("at", "left", "at"),
    taking.fieldAt("text", "right", "text"),
    taking.fieldAt("undeliveredBundle", "left", "undeliveredBundle"),
  ],
);
