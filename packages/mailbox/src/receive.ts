import type { DataObject } from "@estoc/object";
import { bytes, link, optional, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { Post } from "./post.ts";
import { mailboxKeySchema } from "./schema.ts";

export const receive = actionOver(
  schema("Receive", { mailboxKey: link<DataObject<typeof mailboxKeySchema>>(), ciphertext: bytes() }),
  schema("Received Bundle", { inbound: optional(link<DataObject>()) }),
  async ({ data: { mailboxKey, ciphertext } }, reading, clock) => {
    // why: an inbox is found by its key and opens what it is given, so the post needs no transport.
    const inbox = await new Post({ transports: [] }).inbox(mailboxKey.link, reading);
    const delivery = await inbox.receive(ciphertext, reading, clock());
    return delivery === undefined
      ? { result: {}, roots: [] }
      : { result: { inbound: delivery.object }, roots: [delivery.object] };
  },
).taking("mailboxKey", mailboxKeySchema);
