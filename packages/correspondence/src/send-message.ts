import { signatureSchema } from "@estoc/identity";
import type { dispatchSchema } from "@estoc/mailbox";
import type { DataObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { encodeMessageDispatch } from "./message-dispatch.ts";
import { messages } from "./messages.ts";

/**
 * - why: a message that was written is sent again by another Dispatch of it and is not written again, as a
 *   message written again is another message to the one who reads it.
 * - must: the function table of the queryable holds the `peopleFunctions` of `@estoc/people`.
 */
export const sendMessage = actionOver(
  schema("Send Message", { message: link<DataObject<typeof signatureSchema>>() }),
  schema("Dispatched Message", { dispatch: link<DataObject<typeof dispatchSchema>>() }),
  async ({ data: { message } }, reading, clock) => {
    const rows = await reading.bind(messages.rowsWhere("message", message.link)).readRoots();
    for (const row of rows) {
      const { to, from } = row.data;
      const dispatch = await encodeMessageDispatch(
        await row.readLinkedObject(row.data.message.link),
        to.link,
        from.link,
        reading,
        clock(),
      );
      return { result: { dispatch }, roots: [dispatch] };
    }
    throw new Error(`${message.link} is not a message that the store lists`);
  },
).taking("message", signatureSchema);
