import type { SignedIdentityData } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import type { EncodedObject } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";

/**
 * must: a Card is not signed, so anyone can encode one that puts a mailbox of their own beside the
 * Signed Identity of someone else. Record a Card only where whoever handed it over is trusted to say
 * where that identity receives.
 */
export const cardSchema = schema("Card", {
  signedIdentity: link<EncodedObject<SignedIdentityData>>(),
  mailbox: link<EncodedObject<MailboxData>>(),
});

export type CardData = DataOf<typeof cardSchema>;
