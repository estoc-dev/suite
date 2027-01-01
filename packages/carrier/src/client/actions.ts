import { MailboxKey, type mailboxKeySchema, type mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { DataObject, encodeObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver, inboundSchema } from "@estoc/task";
import { CarrierOrigin } from "../carrier-origin.ts";
import { mailboxOfferSchema } from "../schemas.ts";
import { decodeMailboxOffer, fetchMailboxOfferAnswerAt, MailboxOffer } from "./mailbox-offer.ts";

export const fetchMailboxOffer = actionOver(
  schema("Fetch Mailbox Offer", { origin: string() }),
  schema("Fetched Mailbox Offer", { mailboxOffer: link<DataObject<typeof mailboxOfferSchema>>() }),
  async ({ data: { origin } }, reading) => {
    const carrierOrigin = new CarrierOrigin(origin);
    const answer = await fetchMailboxOfferAnswerAt(carrierOrigin);
    const offer = decodeMailboxOffer(answer, carrierOrigin);
    const inbound = encodeObject(inboundSchema, {
      object: await answer.readRootOver(reading.scope),
      via: carrierOrigin.object,
    });
    return { result: { mailboxOffer: offer.object }, roots: [inbound] };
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
