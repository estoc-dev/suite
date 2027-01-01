import { type DataObject, encodeObject } from "@estoc/object";
import { bytes, link, schema } from "@estoc/schema";
import { actionOver, type InboundObject, inboundSchema } from "@estoc/task";
import { mailboxSchema, sealedBundleSchema } from "./schema.ts";

/**
 * - must: give as `mailbox` the one that the ciphertext was taken at, as the ciphertext does not say which it is.
 * - why: the Inbound gives no `via`, as a Mailbox holds both the key to seal to and the transport to post by, so
 *   that a ciphertext came by way of its mailbox says no more of it than that it was sealed to that mailbox.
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
