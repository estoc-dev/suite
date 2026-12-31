import { type dispatchSchema, encodeDispatch, mailboxSchema } from "@estoc/mailbox";
import { DataObject, type Link, type TaggedObject } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import type { Reading } from "@estoc/task";
import { readLatestCardGivenBy } from "./latest-card.ts";

/**
 * why: the mailbox is that of the latest card that `to` gave as the Dispatch is made, and the Dispatch records
 * it. So the store says where the message goes, and a message that is sent again goes where the next one
 * written would.
 */
export async function encodeMessageDispatch(
  message: TaggedObject,
  to: Link<unknown>,
  from: Link<unknown>,
  reading: Reading,
  at: UnixMilliseconds,
): Promise<DataObject<typeof dispatchSchema>> {
  const { mailbox } = await readLatestCardGivenBy(to, from, reading);
  return encodeDispatch(message, new DataObject(await reading.readObject(mailbox.link), mailboxSchema), at);
}
