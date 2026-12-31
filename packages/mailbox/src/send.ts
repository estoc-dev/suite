import { DataObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { unboundActionOver } from "@estoc/task";
import type { Options } from "./mailbox.ts";
import { Post } from "./post.ts";
import { mailboxSchema, type outboundSchema } from "./schema.ts";

export const send = unboundActionOver(
  schema("Send", { root: link(), mailbox: link<DataObject<typeof mailboxSchema>>() }),
  schema("Sent Bundle", { outbound: link<DataObject<typeof outboundSchema>>() }),
  async (request, _, clock, environment: Options) => {
    const { root, mailbox } = request.data;
    const outbox = await new Post(environment).outbox(
      new DataObject(await request.readLinkedObject(mailbox.link), mailboxSchema),
    );
    const outbound = await outbox.send(await request.readLinkedObject(root.link), clock);
    return { result: { outbound }, roots: [outbound] };
  },
).taking("mailbox", mailboxSchema);
