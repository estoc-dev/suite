import { type SignatureData, signatureSchema } from "@estoc/identity";
import { type Options, Post } from "@estoc/mailbox";
import { type EncodedObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { readLatestCardGivenBy } from "./latest-card.ts";
import { messages } from "./messages.ts";

/**
 * - why: the mailbox is read each time the message is sent and is not kept from when it was written. A
 *   Message names no mailbox, and a card that the one it is to gave since says where to write from
 *   then on, so a message that is sent again goes where the next one written would.
 * - must: the function table of the collection queryable holds `correspondenceFunctions`, the `peopleFunctions` of
 *   `@estoc/people` and the `arrivalFunctions` of `@estoc/task`.
 */
export const sendMessage = actionOver(
  schema("Send Message", { message: link<EncodedObject<SignatureData>>() }),
  schema("Sent Message", { outbound: link<EncodedObject>() }),
  async ({ message }, tasks, environment: Options) => {
    const { snapshot } = await tasks.reading();
    for await (const { data } of messages.rowsWhere("message", message).boundTo(snapshot)) {
      const { mailbox } = await readLatestCardGivenBy(data.to.link, data.from.link, snapshot);
      const outbox = await new Post(tasks, environment).outbox(mailbox);
      const outbound = await outbox.send(message.link);
      return { outbound: new LinkValue(outbound.link) };
    }
    throw new Error(`${message.link} is not a message that the store lists`);
  },
).taking("message", signatureSchema);
