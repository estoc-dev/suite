import type { SignatureData, SignedIdentityData } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import type { EncodedObject } from "@estoc/object";
import { type DataOf, link, schema, string, unixMilliseconds } from "@estoc/schema";
import { recordedWrittenObjects } from "@estoc/task";
import { honoredCardsAmong } from "./honored-cards.ts";

const writtenCardSchema = schema("Written Card", {
  signedIdentity: link<EncodedObject<SignedIdentityData>>(),
  identifier: link(),
  card: link<EncodedObject<SignatureData>>(),
  name: string(),
  mailbox: link<EncodedObject<MailboxData>>(),
  at: unixMilliseconds(),
});

export type WrittenCardData = DataOf<typeof writtenCardSchema>;

const honoredCards = honoredCardsAmong(recordedWrittenObjects.linksAt("object"));

/**
 * - why: not only the cards of an identity that the store records a Secret Key of, as `actorFor`
 *   of `@estoc/keyring` tells whether the store signs for an identity when an action is performed.
 * - must: the function table of a queryable that reads these rows holds the `peopleFunctions` of
 *   `@estoc/people`.
 */
export const writtenCards = honoredCards.rowsTaking(writtenCardSchema, (taking) => [
  taking.field("signedIdentity", "signedIdentity"),
  taking.field("identifier", "identifier"),
  taking.field("card", "signature"),
  taking.field("name", "name"),
  taking.field("mailbox", "mailbox"),
  taking.field("at", "at"),
]);
