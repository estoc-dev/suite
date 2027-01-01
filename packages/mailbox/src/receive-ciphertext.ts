import { type DataObject, encodeObject } from "@estoc/object";
import { bytes, link, schema } from "@estoc/schema";
import { actionOver, type InboundObject, inboundSchema } from "@estoc/task";
import { mailboxSchema, sealedBundleSchema } from "./schema.ts";

/**
 * - must: give as `mailbox` the one that the ciphertext was taken at, as the ciphertext does not say which it is.
 * - why: the Inbound gives no `via`, as anyone with the Mailbox has both the key to seal to and the route to
 *   deliver by, so a ciphertext taken at its mailbox is treated as one whose Sealed Bundle was handed over as a file.
 */
export const receiveCiphertext = actionOver(
  schema("Receive Ciphertext", { mailbox: link<DataObject<typeof mailboxSchema>>(), ciphertext: bytes() }),
  schema("Received Ciphertext", { inbound: link<InboundObject>() }),
  async (request) => {
    const { mailbox, ciphertext } = request.data;
    const sealedBundle = encodeObject(sealedBundleSchema, {
      mailbox: await request.readLinkedBlob(mailbox.link),
      ciphertext,
    });
    const inbound = encodeObject(inboundSchema, { object: sealedBundle });
    return { result: { inbound }, roots: [inbound] };
  },
).taking("mailbox", mailboxSchema);
