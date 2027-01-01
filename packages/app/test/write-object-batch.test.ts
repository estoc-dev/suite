import { Collection, collectionSchema, encodeCollection } from "@estoc/collection";
import { encodeObject } from "@estoc/object";
import { ActionHost, objectBatchSchema, writtenObjectSchema } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { readRootLinks } from "../../query/test/links-read.ts";
import { listedAction, writeObjectBatch } from "../src/index.ts";
import { appListing, clientOf, emptyQueryable, image, note } from "./fixtures.ts";

describe("Write Object Batch", () => {
  it("gives the Object Batch of the collection, and records it as a Written Object at the time of the clock, with the closure of the collection", async () => {
    const queryable = emptyQueryable();
    const collection = encodeCollection(new Collection([note]));
    const { result, roots } = await new ActionHost(queryable, () => 7_000).perform(
      writeObjectBatch,
      encodeObject(writeObjectBatch.requestSchema, { collection }),
    );

    const objectBatch = encodeObject(objectBatchSchema, { collection });
    expect(result.data.objectBatch.link).toBe(objectBatch.link);
    const writtenObject = encodeObject(writtenObjectSchema, { object: objectBatch, at: 7_000 });
    expect(roots.map(({ link }) => link)).toEqual([writtenObject.link]);
    expect(await readRootLinks(queryable)).toEqual([writtenObject.link]);
    expect((await queryable.store.get(image.link))?.bytes).toEqual(image.bytes);
  });

  it("lists Collection as its target and rejects a Note without recording anything", async () => {
    const queryable = emptyQueryable();
    const client = clientOf(queryable, appListing([], [listedAction(writeObjectBatch)]));
    const [action] = await client.actions();
    if (action === undefined) throw new Error("the app lists no action");

    expect(action.targets.map(({ field, schema }) => [field, schema.link])).toEqual([
      ["collection", collectionSchema.link],
    ]);
    await expect(client.performEncoded(encodeObject(action.requestSchema, { collection: note }))).rejects.toThrow(
      `not to ${collectionSchema.link}`,
    );
    expect(await readRootLinks(queryable)).toEqual([]);
  });
});
