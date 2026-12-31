import { dispatchSchema, recordedDispatches } from "@estoc/mailbox";
import { DataObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { encodeMessageDispatch } from "./message-dispatch.ts";
import { messages } from "./messages.ts";

/**
 * - why: a message that was written is sent again by a Dispatch that follows one of it and is not written again,
 *   as a message written again is another message to the one who reads it.
 * - why: the request names the Dispatch to follow and not the message, so what asks twice after the same
 *   Dispatch, as a page does that has not read what its first request gave, is given the same Dispatch while the
 *   latest card stays the same.
 * - must: the function table of the queryable holds the `peopleFunctions` of `@estoc/people`.
 */
export const sendMessageAgain = actionOver(
  schema("Send Message Again", { after: link<DataObject<typeof dispatchSchema>>() }),
  schema("Dispatched Message", { dispatch: link<DataObject<typeof dispatchSchema>>() }),
  async ({ data: { after } }, reading) => {
    for (const recorded of await reading.bind(recordedDispatches.rowsWhere("dispatch", after.link)).readRoots()) {
      const rows = await reading.bind(messages.rowsWhere("message", recorded.data.bundle.link)).readRoots();
      for (const row of rows) {
        const dispatch = await encodeMessageDispatch(
          await row.readLinkedObject(row.data.message.link),
          row.data.to.link,
          row.data.from.link,
          reading,
          new DataObject(await recorded.readLinkedObject(after.link), dispatchSchema),
        );
        return { result: { dispatch }, roots: [dispatch] };
      }
    }
    throw new Error(`${after.link} is not a Dispatch that the store records of a message that it lists`);
  },
).taking("after", dispatchSchema);
