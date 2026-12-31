import { type CollectionObject, collectionSchema } from "@estoc/collection";
import { encodeObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver, type ReceiptObject, receiptSchema, writtenObjectsOf } from "@estoc/task";

/** must: perform this of a collection that the user says came in, as nothing here reads whether the store took it. */
export const writeReceipt = actionOver(
  schema("Write Receipt", { collection: link<CollectionObject>() }),
  schema("Written Receipt", { receipt: link<ReceiptObject>() }),
  async (request, _, clock) => {
    const receipt = encodeObject(receiptSchema, {
      collection: await request.readLinkedBlob(request.data.collection.link),
    });
    return { result: { receipt }, roots: writtenObjectsOf([receipt], clock()) };
  },
).taking("collection", collectionSchema);
