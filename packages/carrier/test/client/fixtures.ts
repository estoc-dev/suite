import { CarrierOrigin } from "../../src/carrier-origin.ts";
import { fetchMailboxOfferAt } from "../../src/client/mailbox-offer.ts";

export const mailboxOfferAt = (origin: string) => fetchMailboxOfferAt(new CarrierOrigin(origin));
