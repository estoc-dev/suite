import { type SignedIdentityData, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { type MailboxData, type MailboxKeyData, mailboxKeySchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { type EncodedObject, LinkValue } from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import { type AccountOfferData, accountOfferSchema, type MailboxOfferData, mailboxOfferSchema } from "../schemas.ts";
import { serviceMailboxAt } from "./service-mailbox.ts";
import { Services } from "./services.ts";

const signedIdentityLink = () => link<EncodedObject<SignedIdentityData>>();
const mailboxKeyLink = () => link<EncodedObject<MailboxKeyData>>();

export const fetchService = actionOver(
  schema("Fetch Service", { origin: string() }),
  schema("Fetched Service", { service: link() }),
  async ({ origin }, tasks) => {
    const service = await new Services(tasks).fetch(origin);
    return { service: new LinkValue(service.link) };
  },
);

export const acceptAccountOffer = actionOver(
  schema("Accept Account Offer", { actor: signedIdentityLink(), offer: link<EncodedObject<AccountOfferData>>() }),
  schema("Accepted Account Offer", { acknowledgement: link() }),
  async ({ actor, offer }, tasks) => {
    const accountOffer = await new Services(tasks).accountOffer(offer.link);
    const account = await accountOffer.accept(await actorFor(actor.link, await tasks.reading()));
    return { acknowledgement: new LinkValue(account.link) };
  },
)
  .taking("actor", signedIdentitySchema)
  .taking("offer", accountOfferSchema);

export const openInbox = actionOver(
  schema("Open Inbox", { actor: signedIdentityLink(), offer: link<EncodedObject<MailboxOfferData>>() }),
  schema("Opened Inbox", { mailbox: link<EncodedObject<MailboxData>>(), mailboxKey: mailboxKeyLink() }),
  async ({ actor, offer }, tasks) => {
    const mailboxOffer = await new Services(tasks).mailboxOffer(offer.link);
    const signingActor = await actorFor(actor.link, await tasks.reading());
    // why: the transport object that a service gives is an HTTP one, so the post needs that transport alone.
    const post = new Post(tasks, { transports: [httpTransport] });
    const inbox = await post.openInbox((publicKey) => mailboxOffer.open(signingActor, publicKey));
    return { mailbox: new LinkValue(inbox.mailbox), mailboxKey: new LinkValue(inbox.key) };
  },
)
  .taking("actor", signedIdentitySchema)
  .taking("offer", mailboxOfferSchema);

export const collect = actionOver(
  schema("Collect", { actor: signedIdentityLink(), mailboxKey: mailboxKeyLink() }),
  schema("Collected Bundles", { inbounds: array(link<EncodedObject>()) }),
  async ({ actor, mailboxKey }, tasks) => {
    // why: an inbox is found by its key and collects from a pickup, so the post needs no transport.
    const inbox = await new Post(tasks, { transports: [] }).inbox(mailboxKey.link);
    const collectingActor = await actorFor(actor.link, await tasks.reading());
    const serviceMailbox = await serviceMailboxAt(inbox.mailbox, await tasks.reading());
    if (serviceMailbox === undefined) throw new Error(`the store has no record of opening ${inbox.mailbox}`);
    const deliveries = await inbox.collect(serviceMailbox.pickup(collectingActor, () => tasks.reading()));
    return { inbounds: deliveries.map((delivery) => new LinkValue(delivery.link)) };
  },
)
  .taking("actor", signedIdentitySchema)
  .taking("mailboxKey", mailboxKeySchema);
