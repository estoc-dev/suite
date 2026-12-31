import { Collection, collectionSchema, encodeCollection } from "@estoc/collection";
import { encodeObject } from "@estoc/object";
import { ActionHost, receiptSchema, writtenObjectSchema } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { readRootLinks } from "../../query/test/links-read.ts";
import { listedAction, writeReceipt } from "../src/index.ts";
import { appListing, clientOf, emptyQueryable, image, note } from "./fixtures.ts";

describe("Write Receipt", () => {
  it("gives the Receipt of the collection, and records it as a Written Object at the time of the clock, with the closure of the collection", async () => {
    const queryable = emptyQueryable();
    const collection = encodeCollection(new Collection([note]));
    const { result, roots } = await new ActionHost(queryable, () => 7_000).perform(
      writeReceipt,
      encodeObject(writeReceipt.requestSchema, { collection }),
    );

    const receipt = encodeObject(receiptSchema, { collection });
    expect(result.data.receipt.link).toBe(receipt.link);
    const writtenObject = encodeObject(writtenObjectSchema, { object: receipt, at: 7_000 });
    expect(roots.map(({ link }) => link)).toEqual([writtenObject.link]);
    expect(await readRootLinks(queryable)).toEqual([writtenObject.link]);
    expect((await queryable.store.get(image.link))?.bytes).toEqual(image.bytes);
  });

  it("is told that `collection` takes a Collection, and is refused a request whose collection is a Note, of which nothing is recorded", async () => {
    const queryable = emptyQueryable();
    const client = clientOf(queryable, appListing([], [listedAction(writeReceipt)]));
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
