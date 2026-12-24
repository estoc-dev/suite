import { MailboxKey, mailboxKeySchema, mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { DataObject, Reference } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver, ReceiveBundleTask } from "@estoc/task";
import { CarrierOrigin } from "../carrier-origin.ts";
import { mailboxOfferSchema } from "../schemas.ts";
import { decodeMailboxOffer, fetchMailboxOfferAnswerAt, MailboxOffer } from "./mailbox-offer.ts";

export const fetchMailboxOffer = actionOver(
  schema("Fetch Mailbox Offer", { origin: string() }),
  schema("Fetched Mailbox Offer", { mailboxOffer: link<DataObject<typeof mailboxOfferSchema>>() }),
  async ({ origin }, tasks) => {
    const carrierOrigin = new CarrierOrigin(origin);
    const answer = await fetchMailboxOfferAnswerAt(carrierOrigin);
    const offer = decodeMailboxOffer(answer, carrierOrigin);
    await tasks.run(new ReceiveBundleTask(answer, carrierOrigin.object));
    return { mailboxOffer: Reference.fromBlob(offer.object) };
  },
);

export const openInbox = actionOver(
  schema("Open Inbox", { offer: link<DataObject<typeof mailboxOfferSchema>>() }),
  schema("Opened Inbox", {
    mailbox: link<DataObject<typeof mailboxSchema>>(),
    mailboxKey: link<DataObject<typeof mailboxKeySchema>>(),
  }),
  async ({ offer }, tasks) => {
    const offerObject = await (await tasks.reading()).readObject(offer.link);
    const mailboxOffer = new MailboxOffer(new DataObject(offerObject, mailboxOfferSchema));
    const key = await MailboxKey.generate();
    const transport = await mailboxOffer.open(key.publicKey);
    const inbox = await new Post(tasks, { transports: [httpTransport] }).openInbox(key, transport);
    const opened = await tasks.reading();
    return {
      mailbox: Reference.fromBlob(new DataObject(await opened.readObject(inbox.mailbox), mailboxSchema)),
      mailboxKey: Reference.fromBlob(new DataObject(await opened.readObject(inbox.key), mailboxKeySchema)),
    };
  },
).taking("offer", mailboxOfferSchema);
