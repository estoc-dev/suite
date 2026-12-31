import { type CollectionObject, collectionSchema, computeCollectionName } from "@estoc/collection";
import { DataObject, decodeBlob, encodeObject, type LinkValue, setOf } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { ActionHost, writtenObjectSchema } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { readRootLinks } from "../../query/test/links-read.ts";
import { writeCollection } from "../src/index.ts";
import { emptyQueryable, image, note, noteSchema, queryableOfNote } from "./fixtures.ts";

const plainNote = encodeObject(noteSchema, { text: "with no image" });

const requestOf = (data: Parameters<typeof encodeObject<typeof writeCollection.requestSchema>>[1]) =>
  encodeObject(writeCollection.requestSchema, data);

const readCollection = async ({ store }: Queryable, { link }: LinkValue<CollectionObject>) =>
  new DataObject(await (await store.readHead()).readObject(link), collectionSchema);

describe("Write Collection", () => {
  it("gives the Collection of the roots, and records it as a Written Object at the time of the clock", async () => {
    const queryable = await queryableOfNote();
    const { result, roots } = await new ActionHost(queryable, () => 7_000).perform(
      writeCollection,
      requestOf({ roots: setOf([note, plainNote]) }),
    );

    const collection = await readCollection(queryable, result.data.collection);
    expect(collection.link).toBe(computeCollectionName([note.link, plainNote.link]));
    const writtenObject = encodeObject(writtenObjectSchema, { object: collection, at: 7_000 });
    expect(roots.map(({ link }) => link)).toEqual([writtenObject.link]);
    expect(await readRootLinks(queryable)).toEqual([note.link, writtenObject.link].sort());
  });

  it("takes as a root what the store does not hold, bytes that are no object among them, and no blob that a root links to", async () => {
    const queryable = emptyQueryable();
    const scan = decodeBlob(new TextEncoder().encode("a scan"));
    const { result } = await new ActionHost(queryable, () => 7_000).perform(
      writeCollection,
      requestOf({ roots: setOf([note, scan]) }),
    );

    const collection = await readCollection(queryable, result.data.collection);
    expect(collection.data.roots.map(({ link }) => link).sort()).toEqual([note.link, scan.link].sort());
    expect((await collection.readLinkedBlob(scan.link)).bytes).toEqual(scan.bytes);
    expect((await queryable.store.get(image.link))?.bytes).toEqual(image.bytes);
  });

  it("records the Collection once more where it is written again of the same roots at a later time", async () => {
    const queryable = emptyQueryable();
    const request = requestOf({ roots: setOf([note, plainNote]) });
    const first = await new ActionHost(queryable, () => 7_000).perform(writeCollection, request);
    const second = await new ActionHost(queryable, () => 8_000).perform(writeCollection, request);

    expect(second.result.data.collection.link).toBe(first.result.data.collection.link);
    expect(await readRootLinks(queryable)).toEqual([...first.roots, ...second.roots].map(({ link }) => link).sort());
    expect(second.roots[0]?.link).not.toBe(first.roots[0]?.link);
  });
});
