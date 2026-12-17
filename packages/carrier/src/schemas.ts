import { Blob, type Link } from "@estoc/object";
import { type DataOf, integer, schema, string } from "@estoc/schema";

export const originSchema = schema("Origin", { origin: string() });

export type OriginData = DataOf<typeof originSchema>;

export const mailboxOfferSchema = schema("Mailbox offer", {
  origin: string(),
  retentionMilliseconds: integer(),
  quotaBytes: integer(),
  messageLimitBytes: integer(),
});

export type MailboxOfferData = DataOf<typeof mailboxOfferSchema>;

export type MailboxTerms = Omit<MailboxOfferData, "origin">;

export function computeCiphertextLink(ciphertext: Uint8Array): Link<Uint8Array> {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the link is that of a blob of the ciphertext, which the type of `Blob` does not carry.
  return new Blob(ciphertext).link as Link<Uint8Array>;
}
