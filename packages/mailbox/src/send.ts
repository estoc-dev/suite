import { DataObject, Reference } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { unboundActionOver } from "@estoc/task";
import type { Options } from "./mailbox.ts";
import { Post } from "./post.ts";
import { mailboxSchema } from "./schema.ts";

export const send = unboundActionOver(
  schema("Send", { root: link(), mailbox: link<DataObject<typeof mailboxSchema>>() }),
  schema("Sent Bundle", { outbound: link<DataObject>() }),
  async ({ root, mailbox }, tasks, environment: Options) => {
    const reading = await tasks.reading();
    const outbox = await new Post(tasks, environment).outbox(
      new DataObject(await reading.readObject(mailbox.link), mailboxSchema),
    );
    const outbound = await outbox.send(await reading.readObject(root.link), reading);
    return { outbound: Reference.fromBlob(outbound.object) };
  },
).taking("mailbox", mailboxSchema);
