import { DataObject } from "@estoc/object";
import { link, optional, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { openBundle } from "./open-bundle.ts";
import { type openedBundleSchema, sealedBundleSchema } from "./schema.ts";

export const openSealedBundle = actionOver(
  schema("Open Sealed Bundle", { sealedBundle: link<DataObject<typeof sealedBundleSchema>>() }),
  schema("Opened Sealed Bundle", { openedBundle: optional(link<DataObject<typeof openedBundleSchema>>()) }),
  async (request, reading) => {
    const sealedBundle = new DataObject(
      await request.readLinkedObject(request.data.sealedBundle.link),
      sealedBundleSchema,
    );
    const openedBundle = await openBundle(sealedBundle, reading);
    return openedBundle === undefined ? { result: {}, roots: [] } : { result: { openedBundle }, roots: [openedBundle] };
  },
).taking("sealedBundle", sealedBundleSchema);
