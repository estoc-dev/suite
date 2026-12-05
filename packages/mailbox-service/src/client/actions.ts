import { type SignedIdentityData, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { type MailboxData, type MailboxKeyData, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { type EncodedObject, LinkValue } from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import { type AccountOfferData, accountOfferSchema, type MailboxOfferData, mailboxOfferSchema } from "../schemas.ts";
import { Services } from "./services.ts";

const signedIdentityLink = () => link<EncodedObject<SignedIdentityData>>();

export const fetchService = actionOver(
  schema("Fetch Service", { origin: string() }),
  schema("Fetched Service", {
    service: link(),
    accountOffers: array(link<EncodedObject<AccountOfferData>>()),
    mailboxOffers: array(link<EncodedObject<MailboxOfferData>>()),
  }),
  async ({ origin }, tasks) => {
    const { link, accountOffers, mailboxOffers } = await new Services(tasks).fetch(origin);
    return {
      service: new LinkValue(link),
      accountOffers: accountOffers.map((offer) => new LinkValue(offer.link)),
      mailboxOffers: mailboxOffers.map((offer) => new LinkValue(offer.link)),
    };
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
  schema("Opened Inbox", {
    mailbox: link<EncodedObject<MailboxData>>(),
    mailboxKey: link<EncodedObject<MailboxKeyData>>(),
  }),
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
