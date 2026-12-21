import { type DataObject, Reference } from "@estoc/object";
import { bytes, link, optional, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { Post } from "./post.ts";
import { mailboxKeySchema } from "./schema.ts";

export const receive = actionOver(
  schema("Receive", { mailboxKey: link<DataObject<typeof mailboxKeySchema>>(), ciphertext: bytes() }),
  schema("Received Bundle", { inbound: optional(link<DataObject>()) }),
  async ({ mailboxKey, ciphertext }, tasks) => {
    // why: an inbox is found by its key and opens what it is given, so the post needs no transport.
    const inbox = await new Post(tasks, { transports: [] }).inbox(mailboxKey.link);
    const delivery = await inbox.receive(ciphertext);
    return delivery === undefined ? {} : { inbound: Reference.fromBlob(delivery.object) };
  },
).taking("mailboxKey", mailboxKeySchema);
