import { Closure, type DataObject, encodeObject, type TaggedObject } from "@estoc/object";
import { sendableBlobs } from "@estoc/task";
import { dispatchSchema, type mailboxSchema } from "./schema.ts";

/**
 * why: the closure of the bundle is read as the Dispatch is made, so a bundle that holds what is not sent, as a
 * Secret, is refused where it is asked to be sent and not each time that it is delivered.
 */
export async function encodeDispatch(
  bundle: TaggedObject,
  mailbox: DataObject<typeof mailboxSchema>,
  after?: DataObject<typeof dispatchSchema>,
): Promise<DataObject<typeof dispatchSchema>> {
  const { root, blobs } = await Closure.readFrom(bundle);
  Array.from(sendableBlobs(blobs.values()));
  return encodeObject(dispatchSchema, { bundle: root, mailbox, ...(after === undefined ? {} : { after }) });
}
