import { type DataObject, encodeObject } from "@estoc/object";
import { bytes, link, optional, schema } from "@estoc/schema";
import { actionOver, type InboundObject, inboundSchema } from "@estoc/task";
import { openBundle } from "./open-bundle.ts";
import { mailboxSchema, type openedBundleSchema, sealedBundleSchema } from "./schema.ts";

/**
 * - must: give as `mailbox` the one that the ciphertext was taken at, as the ciphertext does not say which it is.
 * - why: the Inbound gives no `via`, as anyone with the Mailbox has both the key to seal to and the route to
 *   deliver by, so a ciphertext taken at its mailbox is treated as one whose Sealed Bundle was handed over as a file.
 */
export const receiveCiphertext = actionOver(
  schema("Receive Ciphertext", { mailbox: link<DataObject<typeof mailboxSchema>>(), ciphertext: bytes() }),
  schema("Received Ciphertext", {
    inbound: link<InboundObject>(),
    openedBundle: optional(link<DataObject<typeof openedBundleSchema>>()),
  }),
  async (request, reading) => {
    const { mailbox, ciphertext } = request.data;
    const sealedBundle = encodeObject(sealedBundleSchema, {
      mailbox: await request.readLinkedBlob(mailbox.link),
      ciphertext,
    });
    const inbound = encodeObject(inboundSchema, { object: sealedBundle });
    const openedBundle = await openBundle(sealedBundle, reading);
    return openedBundle === undefined
      ? { result: { inbound }, roots: [inbound] }
      : { result: { inbound, openedBundle }, roots: [inbound, openedBundle] };
  },
).taking("mailbox", mailboxSchema);
