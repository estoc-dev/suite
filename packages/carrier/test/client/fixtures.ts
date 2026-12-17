import { CarrierOrigin } from "../../src/carrier-origin.ts";
import { fetchMailboxOfferAt } from "../../src/client/mailbox-offer.ts";

export const fetchOfferAt = (origin: string) => fetchMailboxOfferAt(new CarrierOrigin(origin));
