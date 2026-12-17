import { type MailboxData, type MailboxKeyData, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { type DataObject, LinkValue } from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { type MailboxOfferData, mailboxOfferSchema } from "../schemas.ts";
import { Services } from "./services.ts";

export const fetchService = actionOver(
  schema("Fetch Service", { origin: string() }),
  schema("Fetched Service", { service: link(), mailboxOffers: array(link<DataObject<MailboxOfferData>>()) }),
  async ({ origin }, tasks) => {
    const { link, mailboxOffers } = await new Services(tasks).fetch(origin);
    return {
      service: new LinkValue(link),
      mailboxOffers: mailboxOffers.map((offer) => new LinkValue(offer.link)),
    };
  },
);

export const openInbox = actionOver(
  schema("Open Inbox", { offer: link<DataObject<MailboxOfferData>>() }),
  schema("Opened Inbox", {
    mailbox: link<DataObject<MailboxData>>(),
    mailboxKey: link<DataObject<MailboxKeyData>>(),
  }),
  async ({ offer }, tasks) => {
    const mailboxOffer = await new Services(tasks).mailboxOffer(offer.link);
    // why: the transport object that an offer gives is an HTTP one, so the post needs that transport alone.
    const post = new Post(tasks, { transports: [httpTransport] });
    const inbox = await post.openInbox((publicKey) => mailboxOffer.open(publicKey));
    return { mailbox: new LinkValue(inbox.mailbox), mailboxKey: new LinkValue(inbox.key) };
  },
).taking("offer", mailboxOfferSchema);
