import { signatureSchema } from "@estoc/identity";
import { mailboxSchema, type Options, type outboundSchema, Post } from "@estoc/mailbox";
import { DataObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { unboundActionOver } from "@estoc/task";
import { readLatestCardGivenBy } from "./latest-card.ts";
import { messages } from "./messages.ts";

/**
 * why: the mailbox is read each time the message is sent and is not kept from when it was written. A
 * Message names no mailbox, and a card that the one it is to gave since says where to write from then
 * on, so a message that is sent again goes where the next one written would.
 */
export const sendMessage = unboundActionOver(
  schema("Send Message", { message: link<DataObject<typeof signatureSchema>>() }),
  schema("Sent Message", { outbound: link<DataObject<typeof outboundSchema>>() }),
  async ({ data: { message } }, reading, clock, environment: Options) => {
    const rows = await reading.bind(messages.rowsWhere("message", message.link)).readRoots();
    for (const row of rows) {
      const { mailbox } = await readLatestCardGivenBy(row.data.to.link, row.data.from.link, reading);
      const outbox = await new Post(environment).outbox(
        new DataObject(await reading.readObject(mailbox.link), mailboxSchema),
      );
      const outbound = await outbox.send(await row.readLinkedObject(row.data.message.link), clock);
      return { result: { outbound }, roots: [outbound] };
    }
    throw new Error(`${message.link} is not a message that the store lists`);
  },
).taking("message", signatureSchema);
