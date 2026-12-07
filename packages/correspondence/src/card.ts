import type { MailboxData } from "@estoc/mailbox";
import type { EncodedObject } from "@estoc/object";
import { type DataOf, link, schema, string, unixMilliseconds } from "@estoc/schema";

/**
 * why: a Card does not name the identity it is of. Whoever signs it says so, and a field beside the
 * signature would be a second answer that may differ from the first.
 */
export const cardSchema = schema("Card", {
  name: string(),
  mailbox: link<EncodedObject<MailboxData>>(),
  at: unixMilliseconds(),
});

export type CardData = DataOf<typeof cardSchema>;
