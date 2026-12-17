import { Blob, type Link, ObjectValue, objectFormat } from "@estoc/object";
import { array, type DataOf, integer, link, schema, string, unixMilliseconds } from "@estoc/schema";

export const serviceSchema = schema("Service", {
  origin: string(),
  at: unixMilliseconds(),
  offers: array(link()),
});

export type ServiceData = DataOf<typeof serviceSchema>;

export function formOf({ at: _, ...content }: ServiceData): Link<unknown> {
  return new Blob(objectFormat.encode(new ObjectValue(serviceSchema.link, content))).link;
}

export const originSchema = schema("Origin", { origin: string() });

export type OriginData = DataOf<typeof originSchema>;

export const mailboxOfferSchema = schema("Mailbox offer", {
  identity: link(),
  retentionMilliseconds: integer(),
  quotaBytes: integer(),
  messageLimitBytes: integer(),
});

export type MailboxOfferData = DataOf<typeof mailboxOfferSchema>;

export type MailboxTerms = Omit<MailboxOfferData, "identity">;

export function computeCiphertextLink(ciphertext: Uint8Array): Link<Uint8Array> {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the link is that of a blob of the ciphertext, which the type of `Blob` does not carry.
  return new Blob(ciphertext).link as Link<Uint8Array>;
}
