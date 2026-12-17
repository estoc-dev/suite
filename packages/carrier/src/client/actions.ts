import { type MailboxData, type MailboxKeyData, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { blobsOf, type DataObject, LinkValue, readObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver, ReceiveBundleTask } from "@estoc/task";
import { CarrierOrigin } from "../carrier-origin.ts";
import { type MailboxOfferData, mailboxOfferSchema } from "../schemas.ts";
import { fetchMailboxOfferAt, MailboxOffer } from "./mailbox-offer.ts";

export const fetchMailboxOffer = actionOver(
  schema("Fetch Mailbox Offer", { origin: string() }),
  schema("Fetched Mailbox Offer", { mailboxOffer: link<DataObject<MailboxOfferData>>() }),
  async ({ origin }, tasks) => {
    const carrierOrigin = new CarrierOrigin(origin);
    const { object } = await fetchMailboxOfferAt(carrierOrigin);
    await tasks.run(new ReceiveBundleTask({ link: object.link, blobs: () => blobsOf(object) }, carrierOrigin.object));
    return { mailboxOffer: new LinkValue(object.link) };
  },
);

export const openInbox = actionOver(
  schema("Open Inbox", { offer: link<DataObject<MailboxOfferData>>() }),
  schema("Opened Inbox", {
    mailbox: link<DataObject<MailboxData>>(),
    mailboxKey: link<DataObject<MailboxKeyData>>(),
  }),
  async ({ offer }, tasks) => {
    const mailboxOffer = new MailboxOffer(await readObject(await tasks.reading(), offer.link, mailboxOfferSchema));
    // why: the transport object that an offer gives is an HTTP one, so the post needs that transport alone.
    const post = new Post(tasks, { transports: [httpTransport] });
    const inbox = await post.openInbox((publicKey) => mailboxOffer.open(publicKey));
    return { mailbox: new LinkValue(inbox.mailbox), mailboxKey: new LinkValue(inbox.key) };
  },
).taking("offer", mailboxOfferSchema);
