import { type mailboxKeySchema, type mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { Closure, type DataObject, LinkValue, readObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver, ReceiveBundleTask } from "@estoc/task";
import { CarrierOrigin } from "../carrier-origin.ts";
import { mailboxOfferSchema } from "../schemas.ts";
import { fetchMailboxOfferAt, MailboxOffer } from "./mailbox-offer.ts";

export const fetchMailboxOffer = actionOver(
  schema("Fetch Mailbox Offer", { origin: string() }),
  schema("Fetched Mailbox Offer", { mailboxOffer: link<DataObject<typeof mailboxOfferSchema>>() }),
  async ({ origin }, tasks) => {
    const carrierOrigin = new CarrierOrigin(origin);
    const offer = await fetchMailboxOfferAt(carrierOrigin);
    const { blobs } = await Closure.readFrom(offer.object);
    await tasks.run(new ReceiveBundleTask({ link: offer.link, blobs: () => blobs.values() }, carrierOrigin.object));
    return { mailboxOffer: new LinkValue(offer.link) };
  },
);

export const openInbox = actionOver(
  schema("Open Inbox", { offer: link<DataObject<typeof mailboxOfferSchema>>() }),
  schema("Opened Inbox", {
    mailbox: link<DataObject<typeof mailboxSchema>>(),
    mailboxKey: link<DataObject<typeof mailboxKeySchema>>(),
  }),
  async ({ offer }, tasks) => {
    const mailboxOffer = new MailboxOffer(await readObject(await tasks.reading(), offer.link, mailboxOfferSchema));
    const post = new Post(tasks, { transports: [httpTransport] });
    const inbox = await post.openInbox((publicKey) => mailboxOffer.open(publicKey));
    return { mailbox: new LinkValue(inbox.mailbox), mailboxKey: new LinkValue(inbox.key) };
  },
).taking("offer", mailboxOfferSchema);
