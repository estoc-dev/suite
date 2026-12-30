import type { DataObject } from "@estoc/object";
import { bytes, link, optional, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { readInbox } from "./post.ts";
import { mailboxKeySchema } from "./schema.ts";

export const receive = actionOver(
  schema("Receive", { mailboxKey: link<DataObject<typeof mailboxKeySchema>>(), ciphertext: bytes() }),
  schema("Received Bundle", { inbound: optional(link<DataObject>()) }),
  async ({ data: { mailboxKey, ciphertext } }, reading, clock) => {
    const inbox = await readInbox(mailboxKey.link, reading);
    const delivery = await inbox.receive(ciphertext, reading, clock());
    return delivery === undefined
      ? { result: {}, roots: [] }
      : { result: { inbound: delivery.object }, roots: [delivery.object] };
  },
).taking("mailboxKey", mailboxKeySchema);
