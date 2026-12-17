import { Blob, type DataObject, type Link, ObjectValue, objectFormat } from "@estoc/object";
import { array, bytes, type DataOf, integer, link, schema, string, unixMilliseconds } from "@estoc/schema";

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

/**
 * why: it names the carrier by its identifier, so each carrier's offer has a link of its own, and a
 * signature over it accepts that carrier's offer alone.
 */
export const accountOfferSchema = schema("Account offer", { identity: link() });

export type AccountOfferData = DataOf<typeof accountOfferSchema>;

export const acknowledgementSchema = schema("Acknowledgement", {
  acceptance: link(),
  at: unixMilliseconds(),
});

export type AcknowledgementData = DataOf<typeof acknowledgementSchema>;

/**
 * why: 16 random bytes, so neither the id that senders post to nor the one that the account picks up at
 * can be worked out from the other, nor from what the mailbox is.
 */
export const MAILBOX_ID = /^[0-9a-f]{32}$/;

/**
 * why: it names the carrier by its identifier, as the offer of an account does, so a request for it
 * asks this carrier alone.
 */
export const mailboxOfferSchema = schema("Mailbox offer", {
  identity: link(),
  retentionMilliseconds: integer(),
  quotaBytes: integer(),
  messageLimitBytes: integer(),
});

export type MailboxOfferData = DataOf<typeof mailboxOfferSchema>;

export type MailboxTerms = Omit<MailboxOfferData, "identity">;

/**
 * why: a request holds nothing to set it apart, since each mailbox has a key of its own and so each
 * request is one of its own too.
 */
export const mailboxRequestSchema = schema("Mailbox request", {
  offer: link<DataObject<MailboxOfferData>>(),
  key: bytes(),
});

export type MailboxRequestData = DataOf<typeof mailboxRequestSchema>;

export const mailboxAcknowledgementSchema = schema("Mailbox acknowledgement", {
  request: link(),
  at: unixMilliseconds(),
  sendId: bytes(),
  pickupId: bytes(),
});

export type MailboxAcknowledgementData = DataOf<typeof mailboxAcknowledgementSchema>;

export const openedMailboxSchema = schema("Opened mailbox", {
  transport: link<DataObject>(),
  acknowledgement: link(),
});

export type OpenedMailboxData = DataOf<typeof openedMailboxSchema>;

export const pickupRequestSchema = schema("Pickup request", { mailbox: link() });

export type PickupRequestData = DataOf<typeof pickupRequestSchema>;

export const receiptSchema = schema("Receipt", { mailbox: link(), ciphertext: link<Uint8Array>() });

export function computeCiphertextLink(ciphertext: Uint8Array): Link<Uint8Array> {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the link is that of a blob of the ciphertext, which the type of `Blob` does not carry.
  return new Blob(ciphertext).link as Link<Uint8Array>;
}

export type ReceiptData = DataOf<typeof receiptSchema>;
