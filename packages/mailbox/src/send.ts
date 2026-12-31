import { DataObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { encodeDispatch } from "./dispatch.ts";
import { type dispatchSchema, mailboxSchema } from "./schema.ts";

/** why: the bundle is not sent here, so that the store says that it is to be sent whatever becomes of what asked. */
export const send = actionOver(
  schema("Send", { root: link(), mailbox: link<DataObject<typeof mailboxSchema>>() }),
  schema("Dispatched Bundle", { dispatch: link<DataObject<typeof dispatchSchema>>() }),
  async (request, _, clock) => {
    const { root, mailbox } = request.data;
    const dispatch = await encodeDispatch(
      await request.readLinkedObject(root.link),
      new DataObject(await request.readLinkedObject(mailbox.link), mailboxSchema),
      clock(),
    );
    return { result: { dispatch }, roots: [dispatch] };
  },
).taking("mailbox", mailboxSchema);
