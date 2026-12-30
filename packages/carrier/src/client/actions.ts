import { MailboxKey, type mailboxKeySchema, type mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { DataObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver, encodeInbound } from "@estoc/task";
import { CarrierOrigin } from "../carrier-origin.ts";
import { mailboxOfferSchema } from "../schemas.ts";
import { decodeMailboxOffer, fetchMailboxOfferAnswerAt, MailboxOffer } from "./mailbox-offer.ts";

// why: each reads the clock once the carrier has answered, so what it records is of no earlier time than that.

export const fetchMailboxOffer = actionOver(
  schema("Fetch Mailbox Offer", { origin: string() }),
  schema("Fetched Mailbox Offer", { mailboxOffer: link<DataObject<typeof mailboxOfferSchema>>() }),
  async ({ data: { origin } }, reading, clock) => {
    const carrierOrigin = new CarrierOrigin(origin);
    const answer = await fetchMailboxOfferAnswerAt(carrierOrigin);
    const offer = decodeMailboxOffer(answer, carrierOrigin);
    return {
      result: { mailboxOffer: offer.object },
      roots: [await encodeInbound(answer, reading.scope, clock(), carrierOrigin.object)],
    };
  },
);

export const openInbox = actionOver(
  schema("Open Inbox", { offer: link<DataObject<typeof mailboxOfferSchema>>() }),
  schema("Opened Inbox", {
    mailbox: link<DataObject<typeof mailboxSchema>>(),
    mailboxKey: link<DataObject<typeof mailboxKeySchema>>(),
  }),
  async (request, _, clock) => {
    const offer = await request.readLinkedObject(request.data.offer.link);
    const mailboxOffer = new MailboxOffer(new DataObject(offer, mailboxOfferSchema));
    const key = await MailboxKey.generate();
    const transport = await mailboxOffer.open(key.publicKey);
    const { inbox, roots } = new Post({ transports: [httpTransport] }).openInbox(key, transport, clock());
    return { result: { mailbox: inbox.mailbox, mailboxKey: inbox.key }, roots };
  },
).taking("offer", mailboxOfferSchema);
