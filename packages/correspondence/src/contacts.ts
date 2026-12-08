import { memberObjectOf, recordedStatements } from "@estoc/collection";
import type { SignatureData } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import type { EncodedObject } from "@estoc/object";
import { type DataOf, link, schema, string, unixMilliseconds } from "@estoc/schema";
import { contactSchema } from "./contact.ts";
import { honoredCardsAmong } from "./honored-cards.ts";

const recordedContactSchema = schema("Recorded Contact", {
  identifier: link(),
  card: link<EncodedObject<SignatureData>>(),
  name: string(),
  mailbox: link<EncodedObject<MailboxData>>(),
  at: unixMilliseconds(),
});

export type RecordedContactData = DataOf<typeof recordedContactSchema>;

const honoredCards = honoredCardsAmong(recordedStatements.rowsOf(contactSchema).linksAt("card"));

const honoredCard = memberObjectOf(honoredCards.rowSchema);

/**
 * must: the function table of a collection queryable that reads this index holds the `peopleFunctions` of
 * `@estoc/people` and the `arrivalFunctions` of `@estoc/task`.
 */
export const contacts = honoredCards.rowsTaking(recordedContactSchema, {
  identifier: honoredCard.field("identifier"),
  card: honoredCard.field("signature"),
  name: honoredCard.field("name"),
  mailbox: honoredCard.field("mailbox"),
  at: honoredCard.field("at"),
});
