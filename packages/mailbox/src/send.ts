import { DataObject } from "@estoc/object";
import { link, optional, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { encodeDispatch } from "./dispatch.ts";
import { dispatchSchema, mailboxSchema } from "./schema.ts";

/** why: the bundle is not sent here, so that the store says that it is to be sent whatever becomes of what asked. */
export const send = actionOver(
  schema("Send", {
    root: link(),
    mailbox: link<DataObject<typeof mailboxSchema>>(),
    after: optional(link<DataObject<typeof dispatchSchema>>()),
  }),
  schema("Dispatched Bundle", { dispatch: link<DataObject<typeof dispatchSchema>>() }),
  async (request) => {
    const { root, mailbox, after } = request.data;
    const dispatch = await encodeDispatch(
      await request.readLinkedObject(root.link),
      new DataObject(await request.readLinkedObject(mailbox.link), mailboxSchema),
      after === undefined ? undefined : new DataObject(await request.readLinkedObject(after.link), dispatchSchema),
    );
    return { result: { dispatch }, roots: [dispatch] };
  },
)
  .taking("mailbox", mailboxSchema)
  .taking("after", dispatchSchema);
