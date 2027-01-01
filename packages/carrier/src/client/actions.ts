import { MailboxKey, type mailboxKeySchema, type mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { DataObject, encodeObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver, inboundSchema } from "@estoc/task";
import { CarrierOrigin } from "../carrier-origin.ts";
import { mailboxOfferSchema } from "../schemas.ts";
import { fetchMailboxOfferAt, MailboxOffer } from "./mailbox-offer.ts";

export const fetchMailboxOffer = actionOver(
  schema("Fetch Mailbox Offer", { origin: string() }),
  schema("Fetched Mailbox Offer", { mailboxOffer: link<DataObject<typeof mailboxOfferSchema>>() }),
  async ({ data: { origin } }) => {
    const carrierOrigin = new CarrierOrigin(origin);
    const offer = await fetchMailboxOfferAt(carrierOrigin);
    const inbound = encodeObject(inboundSchema, { object: offer.object, via: carrierOrigin.object });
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
    const post = new Post({ transports: [httpTransport] });
    const { mailbox, mailboxKey, roots } = post.openInbox(key, transport, clock());
    return { result: { mailbox, mailboxKey }, roots };
  },
).taking("offer", mailboxOfferSchema);
