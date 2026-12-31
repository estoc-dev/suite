import type { identitySchema, signatureSchema } from "@estoc/identity";
import type { mailboxSchema } from "@estoc/mailbox";
import type { DataObject, DataOf } from "@estoc/object";
import { roots } from "@estoc/query";
import { link, schema, string, unixMilliseconds } from "@estoc/schema";
import { contactSchema } from "./contact.ts";
import { signedCardsAmong } from "./signed-cards.ts";

const recordedContactSchema = schema("Recorded Contact", {
  identity: link<DataObject<typeof identitySchema>>(),
  card: link<DataObject<typeof signatureSchema>>(),
  name: string(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
});

export type RecordedContactData = DataOf<typeof recordedContactSchema>;

const signedCards = signedCardsAmong(roots.rowsOf(contactSchema).blobsLinkedAt("card"));

/**
 * must: the function table of a queryable that reads these rows holds the `peopleFunctions` of
 * `@estoc/people`.
 */
export const contacts = signedCards.rowsTaking(recordedContactSchema, (taking) => [
  taking.field("identity", "identity"),
  taking.field("card", "signature"),
  taking.field("name", "name"),
  taking.field("mailbox", "mailbox"),
  taking.field("at", "at"),
]);
