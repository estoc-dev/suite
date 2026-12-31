import type { identitySchema, signatureSchema } from "@estoc/identity";
import type { mailboxSchema } from "@estoc/mailbox";
import type { DataObject, DataOf } from "@estoc/object";
import type { RowQuery } from "@estoc/query";
import { link, optional, schema, string, unixMilliseconds } from "@estoc/schema";
import { messages } from "./messages.ts";
import { signedCardsAmong } from "./signed-cards.ts";

const givenCardSchema = schema("Given Card", {
  from: link<DataObject<typeof identitySchema>>(),
  to: link<DataObject<typeof identitySchema>>(),
  message: link<DataObject<typeof signatureSchema>>(),
  card: link<DataObject<typeof signatureSchema>>(),
  name: string(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
  outboundBundle: optional(link()),
});

export type GivenCardData = DataOf<typeof givenCardSchema>;

const signedCards = signedCardsAmong(messages.blobsLinkedAt("body"));

/**
 * - why: joined where the signer of the message is the identity of the card as well as where the body
 *   is the card. A message whose body is a card that another identity signed gives no row, as its
 *   signer shows the card of someone else and does not say where to write to the signer.
 * - why: `at` is that of the card and not that of the message, as the cards of one identity are told
 *   apart by when each says it was made, however each came.
 * - must: a row says who gave a card to whom and not that either is an identity of this store; what
 *   reads the rows checks `from` and `to` where it matters.
 * - must: the function table of a queryable that reads these rows holds the `peopleFunctions`
 *   of `@estoc/people`.
 */
export const givenCards: RowQuery<typeof givenCardSchema> = messages
  .rowsJoinedWhere(signedCards, (sides) => [sides.same("body", "signature"), sides.same("from", "identity")])
  .rowsTaking(givenCardSchema, (taking) => [
    taking.fieldAt("from", "left", "from"),
    taking.fieldAt("to", "left", "to"),
    taking.fieldAt("message", "left", "message"),
    taking.fieldAt("card", "right", "signature"),
    taking.fieldAt("name", "right", "name"),
    taking.fieldAt("mailbox", "right", "mailbox"),
    taking.fieldAt("at", "right", "at"),
    taking.fieldAt("outboundBundle", "left", "outboundBundle"),
  ]);
