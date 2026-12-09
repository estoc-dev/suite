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
 * - must: the function table of a collection queryable that reads this index holds the `peopleFunctions` of
 *   `@estoc/people` and the `arrivalFunctions` of `@estoc/task`.
 */
export const writtenCards = honoredCards
  .rowsTaking(writtenCardSchema)
  .field("signedIdentity", "signedIdentity")
  .field("identifier", "identifier")
  .field("card", "signature")
  .field("name", "name")
  .field("mailbox", "mailbox")
  .field("at", "at")
  .rows();
