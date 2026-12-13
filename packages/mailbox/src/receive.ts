import { LinkValue, type TypedObject } from "@estoc/object";
import { bytes, link, optional, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { Post } from "./post.ts";
import { type MailboxKeyData, mailboxKeySchema } from "./schema.ts";

export const receive = actionOver(
  schema("Receive", { mailboxKey: link<TypedObject<MailboxKeyData>>(), ciphertext: bytes() }),
  schema("Received Bundle", { inbound: optional(link<TypedObject>()) }),
  async ({ mailboxKey, ciphertext }, tasks) => {
    // why: an inbox is found by its key and opens what it is given, so the post needs no transport.
    const inbox = await new Post(tasks, { transports: [] }).inbox(mailboxKey.link);
    const delivery = await inbox.receive(ciphertext);
    return delivery === undefined ? {} : { inbound: new LinkValue(delivery.link) };
  },
).taking("mailboxKey", mailboxKeySchema);
