import type { DataObject } from "@estoc/object";
import { bytes, link, optional, schema } from "@estoc/schema";
import { actionOver, type InboundObject } from "@estoc/task";
import { readInbox } from "./post.ts";
import { mailboxKeySchema } from "./schema.ts";

export const receive = actionOver(
  schema("Receive", { mailboxKey: link<DataObject<typeof mailboxKeySchema>>(), ciphertext: bytes() }),
  schema("Received Bundle", { inbound: optional(link<InboundObject>()) }),
  async ({ data: { mailboxKey, ciphertext } }, reading) => {
    const inbox = await readInbox(mailboxKey.link, reading);
    const inbound = await inbox.receive(ciphertext, reading);
    return inbound === undefined ? { result: {}, roots: [] } : { result: { inbound }, roots: [inbound] };
  },
).taking("mailboxKey", mailboxKeySchema);
