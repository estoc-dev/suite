import { signatureSchema } from "@estoc/identity";
import { mailboxSchema, type Options, Post } from "@estoc/mailbox";
import { DataObject, Reference, readObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { unboundActionOver } from "@estoc/task";
import { readLatestCardGivenBy } from "./latest-card.ts";
import { messages } from "./messages.ts";

/**
 * - why: the mailbox is read each time the message is sent and is not kept from when it was written. A
 *   Message names no mailbox, and a card that the one it is to gave since says where to write from
 *   then on, so a message that is sent again goes where the next one written would.
 * - must: the function table of the queryable holds the `peopleFunctions` of `@estoc/people`.
 */
export const sendMessage = unboundActionOver(
  schema("Send Message", { message: link<DataObject<typeof signatureSchema>>() }),
  schema("Sent Message", { outbound: link<DataObject>() }),
  async ({ message }, tasks, environment: Options) => {
    const reading = await tasks.reading();
    const { members } = await (await reading.rowsOf(messages.rowsWhere("message", message.link))).readRoots();
    for (const { data } of members.values()) {
      const { mailbox } = await readLatestCardGivenBy(data.to.link, data.from.link, reading);
      const outbox = await new Post(tasks, environment).outbox(
        new DataObject(await readObject(mailbox), mailboxSchema),
      );
      const outbound = await outbox.send(await readObject(data.message));
      return { outbound: Reference.fromBlob(outbound.object) };
    }
    throw new Error(`${message.link} is not a message that the store lists`);
  },
).taking("message", signatureSchema);
