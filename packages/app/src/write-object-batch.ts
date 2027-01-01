import { type CollectionObject, collectionSchema } from "@estoc/collection";
import { encodeObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver, type ObjectBatchObject, objectBatchSchema, writtenObjectsOf } from "@estoc/task";

export const writeObjectBatch = actionOver(
  schema("Write Object Batch", { collection: link<CollectionObject>() }),
  schema("Written Object Batch", { objectBatch: link<ObjectBatchObject>() }),
  async (request, _, clock) => {
    const objectBatch = encodeObject(objectBatchSchema, {
      collection: await request.readLinkedBlob(request.data.collection.link),
    });
    return { result: { objectBatch }, roots: writtenObjectsOf([objectBatch], clock()) };
  },
).taking("collection", collectionSchema);
