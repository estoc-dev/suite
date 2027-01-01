import { type DataObject, encodeObject } from "@estoc/object";
import { bytes, link, schema } from "@estoc/schema";
import { actionOver, type InboundObject, inboundSchema } from "@estoc/task";
import { mailboxSchema, sealedBundleSchema } from "./schema.ts";

/** must: give as `mailbox` the one that the ciphertext was taken at, as nothing here opens it to check. */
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
