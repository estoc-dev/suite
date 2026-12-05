import type { SignatureData } from "@estoc/identity";
import { type MailboxData, mailboxSchema } from "@estoc/mailbox";
import type { EncodedObject } from "@estoc/object";
import { signaturesHonoredAsOfArrivalAmong, verifiedSignaturesOf } from "@estoc/people";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { linkedBlob, memberObjectOf, recordedStatements } from "@estoc/store";
import { cardSchema } from "./card.ts";
import { contactSchema } from "./contact.ts";

const recordedContactSchema = schema("Recorded Contact", {
  identifier: link(),
  card: link<EncodedObject<SignatureData>>(),
  name: string(),
  mailbox: link<EncodedObject<MailboxData>>(),
});

export type RecordedContactData = DataOf<typeof recordedContactSchema>;

const card = memberObjectOf(cardSchema);
const mailbox = memberObjectOf(mailboxSchema);

// why: a Card that another store made may link to anything under `mailbox`, and the rows joined to a
// Mailbox there leave out a Card that links to something else.
const honoredCards = signaturesHonoredAsOfArrivalAmong(
  verifiedSignaturesOf(cardSchema, recordedStatements.rowsOf(contactSchema).linksAt("card")),
)
  .rowsJoinedAt(
    "object",
    linkedBlob.rowsTaking(cardSchema, { name: card.field("name"), mailbox: card.field("mailbox") }),
  )
  .rowsJoinedAt(
    "mailbox",
    linkedBlob.rowsTaking(mailboxSchema, { key: mailbox.field("key"), transport: mailbox.field("transport") }),
  );

const honoredCard = memberObjectOf(honoredCards.rowSchema);

/**
 * - why: by the signatures honored as of when each came and not by the ones honored now, so a contact
 *   stays listed after its identity takes out the key that signed the card.
 * - must: the function table of a store that reads this index holds the `peopleFunctions` of
 *   `@estoc/people` and the `arrivalFunctions` of `@estoc/store`.
 */
export const contacts = honoredCards.rowsTaking(recordedContactSchema, {
  identifier: honoredCard.field("identifier"),
  card: honoredCard.field("signature"),
  name: honoredCard.field("name"),
  mailbox: honoredCard.field("mailbox"),
});
