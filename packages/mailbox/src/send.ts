import { type EncodedObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import type { Options } from "./mailbox.ts";
import { Post } from "./post.ts";
import { type MailboxData, mailboxSchema } from "./schema.ts";

export const send = actionOver(
  schema("Send", { root: link(), mailbox: link<EncodedObject<MailboxData>>() }),
  schema("Sent Bundle", { outbound: link<EncodedObject>() }),
  async ({ root, mailbox }, tasks, environment: Options) => {
    const outbox = await new Post(tasks, environment).outbox(mailbox.link);
    const outbound = await outbox.send(root.link);
    return { outbound: new LinkValue(outbound.link) };
  },
).taking("mailbox", mailboxSchema);
