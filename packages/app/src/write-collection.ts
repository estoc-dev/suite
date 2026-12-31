import { Collection, type CollectionObject, encodeCollection } from "@estoc/collection";
import { link, schema, set } from "@estoc/schema";
import { actionOver, writtenObjectsOf } from "@estoc/task";

export const writeCollection = actionOver(
  schema("Write Collection", { roots: set(link()) }),
  schema("Written Collection", { collection: link<CollectionObject>() }),
  async (request, _, clock) => {
    const roots = await Array.fromAsync(request.data.roots, ({ link }) => request.readLinkedBlob(link));
    const collection = encodeCollection(new Collection(roots));
    return { result: { collection }, roots: writtenObjectsOf([collection], clock()) };
  },
);
