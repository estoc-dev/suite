import type { signatureSchema, signedIdentitySchema } from "@estoc/identity";
import type { mailboxSchema } from "@estoc/mailbox";
import type { DataObject, DataOf } from "@estoc/object";
import { link, schema, string, unixMilliseconds } from "@estoc/schema";
import { recordedWrittenObjects } from "@estoc/task";
import { signedCardsAmong } from "./signed-cards.ts";

const writtenCardSchema = schema("Written Card", {
  signedIdentity: link<DataObject<typeof signedIdentitySchema>>(),
  identifier: link(),
  card: link<DataObject<typeof signatureSchema>>(),
  name: string(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
});

export type WrittenCardData = DataOf<typeof writtenCardSchema>;

const signedCards = signedCardsAmong(recordedWrittenObjects.blobsLinkedAt("object"));

/**
 * - why: not only the cards of an identity that the store records a Secret Key of, as `signerFor`
 *   of `@estoc/keyring` tells whether the store signs for an identity when an action is performed.
 * - must: the function table of a queryable that reads these rows holds the `peopleFunctions` of
 *   `@estoc/people`.
 */
export const writtenCards = signedCards.rowsTaking(writtenCardSchema, (taking) => [
  taking.field("signedIdentity", "signedIdentity"),
  taking.field("identifier", "identifier"),
  taking.field("card", "signature"),
  taking.field("name", "name"),
  taking.field("mailbox", "mailbox"),
  taking.field("at", "at"),
]);
