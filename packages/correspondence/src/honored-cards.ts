import type { SignatureData, SignedIdentityData } from "@estoc/identity";
import { type MailboxData, mailboxSchema } from "@estoc/mailbox";
import type { EncodedObject } from "@estoc/object";
import { signaturesHonoredAsOfArrivalAmong, verifiedSignaturesOf } from "@estoc/people";
import { heldBlobs, type LinkData, type Rows } from "@estoc/query";
import { type DataOf, link, schema, string, unixMilliseconds } from "@estoc/schema";
import { cardSchema } from "./card.ts";

const honoredCardSchema = schema("Honored Card", {
  identifier: link(),
  signedIdentity: link<EncodedObject<SignedIdentityData>>(),
  signature: link<EncodedObject<SignatureData>>(),
  name: string(),
  mailbox: link<EncodedObject<MailboxData>>(),
  at: unixMilliseconds(),
});

export type HonoredCardData = DataOf<typeof honoredCardSchema>;

/**
 * - why: by the signatures honored as of when each came and not by the ones honored now, so a card
 *   stays listed after its identity takes out the key that signed it.
 * - why: a Card that another store made may link to anything under `mailbox`, so the cards are those
 *   that are joined to a Mailbox there, which leaves out a Card that links to something else.
 */
export function honoredCardsAmong(links: Rows<LinkData>): Rows<HonoredCardData> {
  return signaturesHonoredAsOfArrivalAmong(verifiedSignaturesOf(cardSchema, links))
    .rowsJoinedAt("object", heldBlobs.rowsOf(cardSchema))
    .rowsTaking(honoredCardSchema, (taking) => [
      taking.fieldAt("identifier", "left", "identifier"),
      taking.fieldAt("signedIdentity", "left", "signedIdentity"),
      taking.fieldAt("signature", "left", "signature"),
      taking.fieldAt("name", "right", "name"),
      taking.fieldAt("mailbox", "right", "mailbox"),
      taking.fieldAt("at", "right", "at"),
    ])
    .rowsJoinedAt("mailbox", heldBlobs.rowsOf(mailboxSchema))
    .linksAt("left")
    .rowsOf(honoredCardSchema);
}
