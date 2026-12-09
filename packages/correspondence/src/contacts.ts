import { recordedStatements } from "@estoc/collection";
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

/**
 * must: the function table of a collection queryable that reads this index holds the `peopleFunctions` of
 * `@estoc/people` and the `arrivalFunctions` of `@estoc/task`.
 */
export const contacts = honoredCards
  .rowsTaking(recordedContactSchema)
  .field("identifier", "identifier")
  .field("card", "signature")
  .field("name", "name")
  .field("mailbox", "mailbox")
  .field("at", "at")
  .rows();
