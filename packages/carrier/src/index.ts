export { fetchService, openInbox } from "./client/actions.ts";
export type { MailboxOffer } from "./client/mailbox-offer.ts";
export { receiveArrivals } from "./client/receive-arrivals.ts";
export { type Service, Services } from "./client/services.ts";
export { locations } from "./locations.ts";
export { recordedIdentityVersions } from "./recorded-identity-versions.ts";
export { recordedSignatures } from "./recorded-signatures.ts";
export {
  type MailboxOfferData,
  type MailboxTerms,
  mailboxOfferSchema,
  type OriginData,
  originSchema,
  type ServiceData,
  serviceSchema,
} from "./schemas.ts";
