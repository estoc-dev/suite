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
    const inbound = await inbox.receive(ciphertext, reading, clock());
    return inbound === undefined ? { result: {}, roots: [] } : { result: { inbound }, roots: [inbound] };
  },
).taking("mailboxKey", mailboxKeySchema);
