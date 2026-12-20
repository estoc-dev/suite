import type { signatureSchema } from "@estoc/identity";
import type { mailboxSchema } from "@estoc/mailbox";
import type { DataObject, DataOf } from "@estoc/object";
import { recordedStatements } from "@estoc/query";
import { link, schema, string, unixMilliseconds } from "@estoc/schema";
import { contactSchema } from "./contact.ts";
import { honoredCardsAmong } from "./honored-cards.ts";

const recordedContactSchema = schema("Recorded Contact", {
  identifier: link(),
  card: link<DataObject<typeof signatureSchema>>(),
  name: string(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
});

export type RecordedContactData = DataOf<typeof recordedContactSchema>;

const honoredCards = honoredCardsAmong(recordedStatements.rowsOf(contactSchema).blobsLinkedAt("card"));

/**
 * must: the function table of a queryable that reads these rows holds the `peopleFunctions` of
 * `@estoc/people`.
 */
export const contacts = honoredCards.rowsTaking(recordedContactSchema, (taking) => [
  taking.field("identifier", "identifier"),
  taking.field("card", "signature"),
  taking.field("name", "name"),
  taking.field("mailbox", "mailbox"),
  taking.field("at", "at"),
]);
