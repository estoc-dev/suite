import { type DataObject, LinkValue, readObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import type { Options } from "./mailbox.ts";
import { Post } from "./post.ts";
import { mailboxSchema } from "./schema.ts";

export const send = actionOver(
  schema("Send", { root: link(), mailbox: link<DataObject<typeof mailboxSchema>>() }),
  schema("Sent Bundle", { outbound: link<DataObject>() }),
  async ({ root, mailbox }, tasks, environment: Options) => {
    const reading = await tasks.reading();
    const outbox = await new Post(tasks, environment).outbox(await readObject(reading, mailbox.link, mailboxSchema));
    const outbound = await outbox.send(await reading.readObject(root.link));
    return { outbound: new LinkValue(outbound.link) };
  },
).taking("mailbox", mailboxSchema);
