import type { identitySchema, signatureSchema } from "@estoc/identity";
import type { mailboxSchema } from "@estoc/mailbox";
import type { DataObject, DataOf } from "@estoc/object";
import { link, schema, string, unixMilliseconds } from "@estoc/schema";
import { recordedWrittenObjects } from "@estoc/task";
import { signedCardsAmong } from "./signed-cards.ts";

const writtenCardSchema = schema("Written Card", {
  identity: link<DataObject<typeof identitySchema>>(),
  card: link<DataObject<typeof signatureSchema>>(),
  name: string(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
});

export type WrittenCardData = DataOf<typeof writtenCardSchema>;

const signedCards = signedCardsAmong(recordedWrittenObjects.blobsLinkedAt("object"));

/**
 * - why: not only the cards of an identity that the store records a Secret Key of, as `signerFor` of
 *   `@estoc/keyring` tells whether the store signs as an identity when an action is performed.
 * - must: the function table of a queryable that reads these rows holds the `peopleFunctions` of
 *   `@estoc/people`.
 */
export const writtenCards = signedCards.rowsTaking(writtenCardSchema, (taking) => [
  taking.field("identity", "identity"),
  taking.field("card", "signature"),
  taking.field("name", "name"),
  taking.field("mailbox", "mailbox"),
  taking.field("at", "at"),
]);
