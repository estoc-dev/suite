import type { MailboxData } from "@estoc/mailbox";
import type { EncodedObject } from "@estoc/object";
import { identityVersionsOver } from "@estoc/people";
import { type DataOf, link, schema } from "@estoc/schema";
import { linkedBlob, memberObjectOf, recordedStatements } from "@estoc/store";
import { cardSchema } from "./card.ts";
import { contactSchema } from "./contact.ts";

const cardPartsSchema = schema("Card Parts", {
  identityVersion: link(),
  mailbox: link<EncodedObject<MailboxData>>(),
});

const recordedContactSchema = schema("Recorded Contact", {
  identifier: link(),
  mailbox: link<EncodedObject<MailboxData>>(),
});

export type RecordedContactData = DataOf<typeof recordedContactSchema>;

const card = memberObjectOf(cardSchema);

const contactsWithIdentityVersion = recordedStatements
  .rowsOf(contactSchema)
  .rowsJoinedAt(
    "card",
    linkedBlob.rowsTaking(cardPartsSchema, {
      identityVersion: card.field("signedIdentity"),
      mailbox: card.field("mailbox"),
    }),
  )
  .rowsJoinedAt("identityVersion", identityVersionsOver(linkedBlob));

const contactWithIdentityVersion = memberObjectOf(contactsWithIdentityVersion.rowSchema);

/**
 * - why: a Card names one version of an identity, and what is sent to a contact goes by the
 *   identifier, which every version of that identity has. So a row is joined to the identity version
 *   of its Card and takes the identifier from there.
 * - must: the function table of a store that reads this index holds the `peopleFunctions` of `@estoc/people`.
 */
export const contacts = contactsWithIdentityVersion.rowsTaking(recordedContactSchema, {
  identifier: contactWithIdentityVersion.field("identifier"),
  mailbox: contactWithIdentityVersion.field("mailbox"),
});
