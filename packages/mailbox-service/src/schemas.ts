import { type EncodedObject, type Link, linkOf, ObjectValue, objectFormat } from "@estoc/object";
import { array, bytes, type DataOf, integer, link, schema, string, unixMilliseconds } from "@estoc/schema";

/**
 * why: the id of an offer is the offer's link, so it names that offer for good, wherever and however
 * often the service starts.
 */
export const ID = /^sha256:[0-9a-f]{64}$/;

export const serviceSchema = schema("Service", {
  origin: string(),
  at: unixMilliseconds(),
  offers: array(link()),
});

export type ServiceData = DataOf<typeof serviceSchema>;

export function formOf({ at: _, ...content }: ServiceData): Link<unknown> {
  return linkOf(objectFormat.encode(new ObjectValue(serviceSchema.link, content)));
}

export const originSchema = schema("Origin", { origin: string() });

export type OriginData = DataOf<typeof originSchema>;

/**
 * why: it names the service by its identifier, so each service's offer has a link of its own, and a
 * signature over it accepts that service's offer alone.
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
 * why: it names the service by its identifier, as the offer of an account does, so a request for it
 * asks this service alone.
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
  offer: link<EncodedObject<MailboxOfferData>>(),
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
  transport: link<EncodedObject>(),
  acknowledgement: link(),
});

export type OpenedMailboxData = DataOf<typeof openedMailboxSchema>;

/**
 * why: the mailbox goes by its request rather than by the service's signature over its acknowledgement,
 * which the service signs again once a crisis of its root cuts the signature.
 */
export const pickupRequestSchema = schema("Pickup request", { mailbox: link() });

export type PickupRequestData = DataOf<typeof pickupRequestSchema>;

export const pickupAnswerSchema = schema("Pickup answer", { ciphertexts: array(link<Uint8Array>()) });

export type PickupAnswerData = DataOf<typeof pickupAnswerSchema>;

/**
 * - why: an object of its own rather than a field of the pickup request, so that asking for what waits
 *   says nothing of what the receiver is done with, and the service does each as it comes.
 * - why: it names the ciphertext rather than one time it came in: the same bytes that come in again
 *   are what the receiver is done with, whichever post brought them.
 */
export const receiptSchema = schema("Receipt", { mailbox: link(), ciphertext: link<Uint8Array>() });

export type ReceiptData = DataOf<typeof receiptSchema>;

/** why: it holds nothing, since the socket it comes on is open at one mailbox, and what came in is asked for. */
export const arrivalNoticeSchema = schema("Arrival notice", {});

export type ArrivalNoticeData = DataOf<typeof arrivalNoticeSchema>;
