import type { MailboxData } from "@estoc/mailbox";
import type { EncodedObject } from "@estoc/object";
import { signaturesHonoredAsOfArrivalAmong, signedIdentityArrivals, verifiedSignaturesOf } from "@estoc/people";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { linkedBlob, memberObjectOf, recordedStatements } from "@estoc/store";
import { cardSchema } from "./card.ts";
import { contactSchema } from "./contact.ts";

const cardFieldsSchema = schema("Card Fields", {
  name: string(),
  mailbox: link<EncodedObject<MailboxData>>(),
});

const recordedContactSchema = schema("Recorded Contact", {
  identifier: link(),
  name: string(),
  mailbox: link<EncodedObject<MailboxData>>(),
});

export type RecordedContactData = DataOf<typeof recordedContactSchema>;

const card = memberObjectOf(cardSchema);

const recordedCards = signaturesHonoredAsOfArrivalAmong(
  verifiedSignaturesOf(cardSchema, recordedStatements.rowsOf(contactSchema).linksAt("card")),
  signedIdentityArrivals,
).rowsJoinedAt(
  "object",
  linkedBlob.rowsTaking(cardFieldsSchema, { name: card.field("name"), mailbox: card.field("mailbox") }),
);

const recordedCard = memberObjectOf(recordedCards.rowSchema);

/**
 * - why: by the signatures honored as of when each came and not by the ones honored now, so a contact
 *   stays listed after its identity takes out the key that signed the card.
 * - must: the function table of a store that reads this index holds the `peopleFunctions` of
 *   `@estoc/people` and the `arrivalFunctions` of `@estoc/store`.
 */
export const contacts = recordedCards.rowsTaking(recordedContactSchema, {
  identifier: recordedCard.field("identifier"),
  name: recordedCard.field("name"),
  mailbox: recordedCard.field("mailbox"),
});
