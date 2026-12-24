import { type DataOf, type Link, linkOf } from "@estoc/object";
import { integer, schema, string } from "@estoc/schema";
import { sha256 } from "@noble/hashes/sha2.js";

export const originSchema = schema("Origin", { origin: string() });

export const mailboxOfferSchema = schema("Mailbox offer", {
  origin: string(),
  retentionMilliseconds: integer(),
  quotaBytes: integer(),
  messageLimitBytes: integer(),
});

export type MailboxOfferData = DataOf<typeof mailboxOfferSchema>;

export type MailboxTerms = Omit<MailboxOfferData, "origin">;

export function computeCiphertextLink(ciphertext: Uint8Array): Link<Uint8Array> {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the link is of the ciphertext, which the type that `linkOf` gives does not carry.
  return linkOf(sha256(ciphertext)) as Link<Uint8Array>;
}
