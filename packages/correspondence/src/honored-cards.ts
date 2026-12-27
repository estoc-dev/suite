import type { signatureSchema, signedIdentitySchema } from "@estoc/identity";
import { mailboxSchema } from "@estoc/mailbox";
import type { DataObject } from "@estoc/object";
import { signaturesHonoredAsOfArrivalAmong, verifiedSignaturesOf } from "@estoc/people";
import { heldBlobs, type Query, type RowQuery } from "@estoc/query";
import { link, schema, string, unixMilliseconds } from "@estoc/schema";
import { cardSchema } from "./card.ts";

const honoredCardSchema = schema("Honored Card", {
  identifier: link(),
  signedIdentity: link<DataObject<typeof signedIdentitySchema>>(),
  signature: link<DataObject<typeof signatureSchema>>(),
  name: string(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
});

/**
 * - why: by the signatures honored as of when each came and not by the ones honored now, so a card
 *   stays listed after its identity takes out the key that signed it.
 * - why: a Card that another store made may link to anything under `mailbox`, so the cards are those
 *   that are joined to a Mailbox there, which leaves out a Card that links to something else.
 */
export function honoredCardsAmong(blobs: Query): RowQuery<typeof honoredCardSchema> {
  const honoredCards = signaturesHonoredAsOfArrivalAmong(verifiedSignaturesOf(cardSchema, blobs))
    .rowsJoinedAt("object", heldBlobs.rowsOf(cardSchema))
    .rowsTaking(honoredCardSchema, (taking) => [
      taking.fieldAt("identifier", "left", "identifier"),
      taking.fieldAt("signedIdentity", "left", "signedIdentity"),
      taking.fieldAt("signature", "left", "signature"),
      taking.fieldAt("name", "right", "name"),
      taking.fieldAt("mailbox", "right", "mailbox"),
      taking.fieldAt("at", "right", "at"),
    ]);
  return honoredCards
    .rowsJoinedAt("mailbox", heldBlobs.rowsOf(mailboxSchema))
    .collectionLinkedAt("left", honoredCards.memberType);
}
