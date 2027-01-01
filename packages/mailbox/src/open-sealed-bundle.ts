import { DataObject, encodeObject } from "@estoc/object";
import { link, optional, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { readOpenerOf } from "./held-mailbox-keys.ts";
import { openCiphertext } from "./open-ciphertext.ts";
import { openedBundleSchema, sealedBundleSchema } from "./schema.ts";

export const openSealedBundle = actionOver(
  schema("Open Sealed Bundle", { sealedBundle: link<DataObject<typeof sealedBundleSchema>>() }),
  schema("Opened Sealed Bundle", { openedBundle: optional(link<DataObject<typeof openedBundleSchema>>()) }),
  async (request, reading) => {
    const sealedBundle = new DataObject(
      await request.readLinkedObject(request.data.sealedBundle.link),
      sealedBundleSchema,
    );
    const { mailbox, ciphertext } = sealedBundle.data;
    const opener = await readOpenerOf(mailbox.link, reading);
    const object = opener && (await openCiphertext(ciphertext, opener, reading.scope));
    if (object === undefined) return { result: {}, roots: [] };
    const openedBundle = encodeObject(openedBundleSchema, { sealedBundle, object });
    return { result: { openedBundle }, roots: [openedBundle] };
  },
).taking("sealedBundle", sealedBundleSchema);
