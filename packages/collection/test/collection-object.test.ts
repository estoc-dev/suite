import {
  AbsentLinkedBlob,
  type Blob,
  Closure,
  DecodedObject,
  decodeBlob,
  encodeObject,
  objectFitting,
  Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import {
  type Closed,
  Collection,
  type CollectionObject,
  collectionSchema,
  computeCollectionName,
  encodeCollection,
  readClosedCollection,
  readClosedCollectionOf,
} from "../src/index.ts";

const pointer = schema("Pointer", { to: link() });
const pointerTo = (linked: Blob) => encodeObject(pointer, { to: linked });
const pair = schema("Pair", { first: link(), second: link() });

const text = decodeBlob(new TextEncoder().encode("a plain blob"));
const inner = pointerTo(text);
const outer = pointerTo(inner);

const linksOf = (...blobs: Blob[]) => new Set(blobs.map(({ link }) => link));
const collectionObjectOf = (...roots: Blob[]) => encodeCollection(new Collection(roots));

async function readLinks(collection: Closed<Collection<Blob>>) {
  const [roots, blobs] = await Promise.all([collection.readRoots(), collection.readBlobs()]);
  return { roots: linksOf(...roots), blobs: linksOf(...blobs) };
}

function readOver(object: CollectionObject, blobs: Iterable<Blob>): Promise<Closed<Collection<Blob>>> {
  const fittingObject = objectFitting(new Closure(new DecodedObject(object.bytes), blobs).root, collectionSchema);
  assert.exists(fittingObject);
  return readClosedCollectionOf(fittingObject);
}

async function readWithClosureAlone(object: CollectionObject): Promise<Closed<Collection<Blob>>> {
  const { blobs } = await Closure.readFrom(object);
  return readOver(
    object,
    Array.from(blobs.values(), ({ bytes }) => decodeBlob(bytes)),
  );
}

describe("the object of a collection", () => {
  it.for([
    ["no root", []],
    ["one root", [outer]],
    ["several roots, a plain blob among them", [outer, inner, text]],
  ] as const)(
    "has as its link the name of the closed collection read of its roots, where it has %s",
    async ([, roots]) => {
      const object = collectionObjectOf(...roots);
      expect(object.link).toBe(computeCollectionName(roots.map(({ link }) => link)));
      expect(object.link).toBe(await (await readClosedCollection(new Collection<Blob>(roots))).readName());
    },
  );

  it("reads each of its roots and what they reach, the Collection schema too", async () => {
    const { blobs } = await Closure.readFrom(collectionObjectOf(outer, text));
    expect(new Set(blobs.keys())).toEqual(
      linksOf(collectionObjectOf(outer, text), collectionSchema, outer, inner, text, pointer, schemaRoot),
    );
  });
});

describe("the closed collection read of a collection object that is held with its closure alone", () => {
  it.for([
    ["no root", []],
    ["one root", [outer]],
    ["a root and an object that it reaches", [outer, inner]],
    ["a plain blob as its one root", [text]],
  ] as const)(
    "has the roots, the blobs and the name of the one read of those roots, where it has %s",
    async ([, roots]) => {
      const writtenCollection = await readClosedCollection(new Collection<Blob>(roots));
      const readCollection = await readWithClosureAlone(collectionObjectOf(...roots));
      expect(await readLinks(readCollection)).toEqual(await readLinks(writtenCollection));
      expect(await readCollection.readName()).toBe(await writtenCollection.readName());
    },
  );

  it("gives an object that a root reaches whether or not it is a root too, under another name for each", async () => {
    const [ofOuter, ofBoth] = [collectionObjectOf(outer), collectionObjectOf(outer, inner)];
    const [collectionOfOuter, collectionOfBoth] = [
      await readWithClosureAlone(ofOuter),
      await readWithClosureAlone(ofBoth),
    ];
    for (const collection of [collectionOfOuter, collectionOfBoth])
      expect((await collection.get(inner.link))?.bytes).toEqual(inner.bytes);
    expect([(await readLinks(collectionOfOuter)).roots, (await readLinks(collectionOfBoth)).roots]).toEqual([
      linksOf(outer),
      linksOf(outer, inner),
    ]);
    expect(await collectionOfOuter.readName()).toBe(ofOuter.link);
    expect(await collectionOfBoth.readName()).toBe(ofBoth.link);
    expect(ofBoth.link).not.toBe(ofOuter.link);
  });

  it("holds once a blob that two of its roots link to", async () => {
    const other = encodeObject(pair, { first: text, second: inner });
    const { blobs } = await readLinks(await readWithClosureAlone(collectionObjectOf(inner, other)));
    expect(blobs).toEqual(linksOf(inner, other, text, pointer, pair, schemaRoot));
  });

  it("gives each object as one that reads its closure", async () => {
    const collection = await readWithClosureAlone(collectionObjectOf(outer));
    const root = (await collection.readRoots()).get(outer.link);
    assert.instanceOf(root, TaggedObject);
    expect((await Closure.readFrom(root)).blobs.size).toBe(5);
    for (const reachedObject of [await collection.get(inner.link), (await collection.readBlobs()).get(inner.link)]) {
      assert.instanceOf(reachedObject, TaggedObject);
      expect((await reachedObject.readLinkedBlob(text.link)).bytes).toEqual(text.bytes);
    }
  });

  it("has a collection object among its roots as a root, and not the roots of that one", async () => {
    const ofOuter = collectionObjectOf(outer);
    const collection = await readWithClosureAlone(collectionObjectOf(ofOuter));
    expect(await readLinks(collection)).toEqual({
      roots: linksOf(ofOuter),
      blobs: linksOf(ofOuter, collectionSchema, outer, inner, text, pointer, schemaRoot),
    });
  });

  it("is not read where the blobs held with the object leave out a root, or what a root links to", async () => {
    const object = collectionObjectOf(outer, text);
    const heldBlobs = [object, collectionSchema, outer, inner, text, pointer, schemaRoot].map(({ bytes }) =>
      decodeBlob(bytes),
    );
    for (const absent of [text, inner]) {
      const blobs = new Collection(heldBlobs.filter(({ link }) => link !== absent.link));
      const scope = new Scope(async (link) => blobs.get(link));
      const fittingObject = objectFitting(new TaggedObject(new DecodedObject(object.bytes), scope), collectionSchema);
      assert.exists(fittingObject);
      await expect(readClosedCollectionOf(fittingObject)).rejects.toThrow(AbsentLinkedBlob);
    }
  });
});
