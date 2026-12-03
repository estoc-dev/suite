export { acknowledgements, mailboxServiceFunctions } from "./acknowledgements.ts";
export {
  type Account,
  type AccountOffer,
  type MailboxOffer,
  type Service,
  Services,
} from "./client.ts";
export { acceptAccountOffer, collect, fetchService, openInbox } from "./client-actions.ts";
export { locations } from "./locations.ts";
export { openedMailboxes } from "./opened-mailboxes.ts";
export { recordedIdentityVersions } from "./recorded-identity-versions.ts";
export { recordedSignatures } from "./recorded-signatures.ts";
export {
  type AccountOfferData,
  type AcknowledgementData,
  type ArrivalNoticeData,
  accountOfferSchema,
  acknowledgementSchema,
  arrivalNoticeSchema,
  type MailboxAcknowledgementData,
  type MailboxOfferData,
  type MailboxRequestData,
  type MailboxTerms,
  mailboxAcknowledgementSchema,
  mailboxOfferSchema,
  mailboxRequestSchema,
  type OpenedMailboxData,
  type OriginData,
  openedMailboxSchema,
  originSchema,
  type PickupAnswerData,
  type PickupRequestData,
  pickupAnswerSchema,
  pickupRequestSchema,
  type ReceiptData,
  receiptSchema,
  type ServiceData,
  serviceSchema,
} from "./schemas.ts";
