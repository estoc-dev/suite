export type { Correspondence } from "./correspondence.ts";
export { grant, sendTo } from "./correspondence-actions.ts";
export {
  latestMailboxGrantFrom,
  type MailboxGrant,
  mailboxGrants,
  mailboxGrantsFrom,
  mailboxGrantTo,
} from "./grant.ts";
export { heldMailboxKeys } from "./held-mailbox-keys.ts";
export { MailboxKey } from "./key.ts";
export { type Mailbox, mailboxAt, type Options, type Route, type Transport, UndeliveredMessage } from "./mailbox.ts";
export type { Arrival, Pickup } from "./pickup.ts";
export { type Delivery, type Inbox, type Outbox, Post } from "./post.ts";
export { receive } from "./receive.ts";
export {
  type MailboxData,
  type MailboxGrantData,
  type MailboxKeyData,
  mailboxGrantSchema,
  mailboxKeySchema,
  mailboxSchema,
  type OutboundData,
  outboundSchema,
} from "./schema.ts";
export { send } from "./send.ts";
export { signedIdentityArrivals } from "./signed-identity-arrivals.ts";
