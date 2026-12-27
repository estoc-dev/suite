import {
  AbsentBlob,
  BareLink,
  type Blob,
  blobAt,
  Closure,
  type DataObject,
  DecodedObject,
  decodeBlob,
  ExtendedScope,
  encodeObject,
  encodeSchema,
  type Link,
  ObjectValue,
  objectFormat,
  Reference,
  type Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  type Closed,
  Collection,
  closedBlobsOf,
  closedCollectionOf,
  mergeClosedCollections,
  readClosedCollection,
  splitClosedCollection,
} from "../src/index.ts";

const noBlobs: Scope = { get: async () => undefined };

const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
const pair = encodeSchema({ title: "Pair", fields: { a: { type: "link" }, b: { type: "link" } } });
const pointerTo = (link: Link<unknown>) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(pointer.link, { to: new BareLink(link) })));

const text = decodeBlob(new TextEncoder().encode("a plain blob"));
const inner = pointerTo(text.link);
const outer = pointerTo(inner.link);
const elsewhere = pointerTo(pointer.link);
const scopedBlobs = [outer, inner, text, elsewhere, pointer, schemaRoot];
const scope = new ExtendedScope(noBlobs, scopedBlobs);
const [readOuter, readInner] = [new TaggedObject(outer, scope), new TaggedObject(inner, scope)];
const outerReadWithoutText = new TaggedObject(outer, new ExtendedScope(noBlobs, [inner, pointer, schemaRoot]));

const linksOf = (...blobs: Blob[]) => new Set(blobs.map(({ link }) => link));
const linksOfOuter = linksOf(outer, inner, text, pointer, schemaRoot);
const linksOfInner = linksOf(inner, text, pointer, schemaRoot);

async function readLinks(collection: Closed<Collection<Blob>>) {
  const [roots, blobs] = await Promise.all([collection.readRoots(), collection.readBlobs()]);
  return { roots: linksOf(...roots), blobs: linksOf(...blobs) };
}

async function readLinksGiven(collection: Closed<Collection<Blob>>) {
  const links = scopedBlobs.map(({ link }) => link);
  const blobsGiven = await Promise.all(links.map((link) => blobAt(collection, link)));
  return new Set(links.filter((_, index) => blobsGiven[index] !== undefined));
}

const readClosedRoots = <T extends Blob>(...roots: T[]) => readClosedCollection(new Collection(roots));

function rootTellingReads() {
  const linksRead: Link<unknown>[] = [];
  const root = new TaggedObject(inner, {
    get: async (link) => {
      linksRead.push(link);
      const blob = await scope.get(link);
      return blob && decodeBlob(blob.bytes);
    },
  });
  return { root, linksRead };
}

describe("the closed collection read of roots", () => {
  it("holds the roots, what they link to and theirs in turn, their schemas and the schema root", async () => {
    expect(await readLinks(await readClosedRoots(readOuter))).toEqual({ roots: linksOf(outer), blobs: linksOfOuter });
  });

  it("gives a blob in it for the link, and none for a blob that the roots were read of and do not reach", async () => {
    const collection = await readClosedRoots(readOuter);
    expect((await collection.get(outer.link))?.bytes).toEqual(outer.bytes);
    expect((await collection.get(text.link))?.bytes).toEqual(text.bytes);
    expect(await readLinksGiven(collection)).toEqual(linksOfOuter);
  });

  it("keeps the same blobs when a reachable object becomes another root", async () => {
    const [ofOuter, ofBoth] = [await readClosedRoots(readOuter), await readClosedRoots(readOuter, readInner)];
    expect((await readLinks(ofBoth)).blobs).toEqual((await readLinks(ofOuter)).blobs);
    expect((await readLinks(ofBoth)).roots).toEqual(linksOf(outer, inner));
  });

  it("is refused where an object reached from a root reads no blob for a link, by an error that has the link", async () => {
    const reading = readClosedRoots(outerReadWithoutText);
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: text.link });
  });

  it("is refused when one root cannot read a reachable blob even though another root can", async () => {
    await expect(readClosedRoots(outerReadWithoutText, readInner)).rejects.toMatchObject({ link: text.link });
    await expect(readClosedRoots(readInner, outerReadWithoutText)).rejects.toMatchObject({ link: text.link });
  });

  it("is refused where an object that a root links to reads a scope of its own without a blob it links to, though the root reads that blob for another of its links", async () => {
    const pairOf = (first: TaggedObject) =>
      encodeObject(pair, { a: Reference.fromBlob(first), b: Reference.fromBlob(text) });
    const innerReadingNoText = new TaggedObject(inner, new ExtendedScope(noBlobs, [pointer, schemaRoot]));
    await expect(readClosedRoots(pairOf(innerReadingNoText))).rejects.toMatchObject({ link: text.link });
    const collection = await readClosedRoots(pairOf(readInner));
    expect(await new Reference(inner.link, collection).read()).toBe(readInner);
    const parts = await splitClosedCollection(closedBlobsOf(collection));
    expect(await readLinks(mergeClosedCollections(parts))).toEqual(await readLinks(closedBlobsOf(collection)));
  });

  it("reads nothing of the roots after one that is refused", async () => {
    const { root, linksRead } = rootTellingReads();
    await expect(readClosedRoots(new TaggedObject(outer, noBlobs), root)).rejects.toBeInstanceOf(AbsentBlob);
    expect(linksRead).toEqual([]);
    await readClosedRoots(root);
    expect(new Set(linksRead)).toEqual(linksOf(text, pointer, schemaRoot));
  });

  it("holds nothing where there are no roots", async () => {
    expect(await readLinks(await readClosedRoots())).toEqual({ roots: new Set(), blobs: new Set() });
  });

  it("holds a root that is no object and nothing more", async () => {
    expect(await readLinks(await readClosedRoots(text))).toEqual({ roots: linksOf(text), blobs: linksOf(text) });
  });

  it("gives a root read by a schema as it is given: among its roots, for its link and to a reference that reads it", async () => {
    const linked = encodeObject(pointer, { to: Reference.fromBlob(text) });
    const row = encodeObject(pointer, { to: Reference.fromBlob(linked) });
    const collection = await readClosedRoots(row);
    expectTypeOf(collection).toEqualTypeOf<Closed<Collection<DataObject<typeof pointer>>>>();
    expect((await collection.readRoots()).get(row.link)).toBe(row);
    expect(await collection.get(row.link)).toBe(row);
    expect(await new Reference(row.link, collection).read()).toBe(row);
    expect((await readLinks(collection)).blobs).toEqual(linksOf(row, linked, text, pointer, schemaRoot));
  });

  it("gives a root for its link, where another root links to an object of that link that is not the root, whichever is given first", async () => {
    const row = encodeObject(pointer, { to: Reference.fromBlob(text) });
    expect(row.link).toBe(inner.link);
    for (const collection of [await readClosedRoots(row, readOuter), await readClosedRoots(readOuter, row)]) {
      expect(await collection.get(row.link)).toBe(row);
      expect(await new Reference(row.link, collection).read()).toBe(row);
      expect((await collection.readBlobs()).get(row.link)).toBe(row);
    }
  });
});

describe("a closed collection split by its roots", () => {
  it("gives for each root the closed collection of that root alone", async () => {
    const parts = await splitClosedCollection(await readClosedRoots(readOuter, readInner));
    expect(parts).toHaveLength(2);
    expect(await Promise.all(parts.map(readLinks))).toEqual(
      expect.arrayContaining([
        { roots: linksOf(outer), blobs: linksOfOuter },
        { roots: linksOf(inner), blobs: linksOfInner },
      ]),
    );
  });

  it("reads nothing of the roots after one that is refused", async () => {
    const { root, linksRead } = rootTellingReads();
    const roots = new Collection([new TaggedObject(outer, noBlobs), root]);
    const whole = { get: noBlobs.get, readRoots: async () => roots, readBlobs: async () => roots };
    await expect(splitClosedCollection(whole)).rejects.toBeInstanceOf(AbsentBlob);
    expect(linksRead).toEqual([]);
  });

  it("is merged back into the roots and blobs it had", async () => {
    const whole = await readClosedRoots(readOuter, readInner, text);
    const merged = mergeClosedCollections(await splitClosedCollection(whole));
    expect(await readLinks(merged)).toEqual(await readLinks(whole));
  });
});

describe("closed collections merged", () => {
  it("hold the roots and blobs of the closed collection read of all their roots", async () => {
    const readElsewhere = new TaggedObject(elsewhere, scope);
    const merged = mergeClosedCollections([await readClosedRoots(readInner), await readClosedRoots(readElsewhere)]);
    expect(await readLinks(merged)).toEqual(await readLinks(await readClosedRoots(readInner, readElsewhere)));
  });

  it("read nothing of those after one that is refused", async () => {
    const reads: string[] = [];
    const refuse = async () => {
      throw new AbsentBlob(text.link);
    };
    const refused = { get: refuse, readRoots: refuse, readBlobs: refuse };
    const telling = (name: string) => async () => {
      reads.push(name);
      return new Collection<Blob>([text]);
    };
    const next = { get: noBlobs.get, readRoots: telling("roots"), readBlobs: telling("blobs") };
    await expect(mergeClosedCollections<Blob>([refused, next]).readRoots()).rejects.toBeInstanceOf(AbsentBlob);
    await expect(mergeClosedCollections<Blob>([refused, next]).readBlobs()).rejects.toBeInstanceOf(AbsentBlob);
    expect(reads).toEqual([]);
    await readLinks(mergeClosedCollections<Blob>([next]));
    expect(new Set(reads)).toEqual(new Set(["blobs", "roots"]));
  });

  it("give a root of any of them for its link, where another of them holds an object of that link that is not the root, whichever is given first", async () => {
    const row = encodeObject(pointer, { to: Reference.fromBlob(text) });
    const [ofRow, ofOuter] = [await readClosedRoots<Blob>(row), await readClosedRoots<Blob>(readOuter)];
    for (const merged of [mergeClosedCollections([ofRow, ofOuter]), mergeClosedCollections([ofOuter, ofRow])]) {
      expect(await merged.get(row.link)).toBe(row);
      expect((await merged.readBlobs()).get(row.link)).toBe(row);
    }
  });

  it("give a blob that any of them holds for the link, and none for a blob that their roots read and do not reach", async () => {
    const merged = mergeClosedCollections([await readClosedRoots(text), await readClosedRoots(readInner)]);
    expect((await merged.get(inner.link))?.bytes).toEqual(inner.bytes);
    expect(await readLinksGiven(merged)).toEqual(linksOfInner);
  });
});

describe("the blobs of a closed collection, as a closed collection", () => {
  it("are its roots and its blobs", async () => {
    const closedBlobs = closedBlobsOf(await readClosedRoots(readOuter));
    expect(await readLinks(closedBlobs)).toEqual({ roots: linksOfOuter, blobs: linksOfOuter });
  });

  it("hold what the closed collection read of them as roots holds", async () => {
    const closedBlobs = closedBlobsOf(await readClosedRoots(readOuter));
    expect(await readLinks(await readClosedCollection(await closedBlobs.readRoots()))).toEqual(
      await readLinks(closedBlobs),
    );
  });

  it("give for a link each of those blobs, and none for a blob that its roots read and do not reach", async () => {
    const closedBlobs = closedBlobsOf(await readClosedRoots(readOuter));
    expect((await closedBlobs.get(text.link))?.bytes).toEqual(text.bytes);
    expect(await readLinksGiven(closedBlobs)).toEqual(linksOfOuter);
  });

  it("are the same taken of themselves", async () => {
    const closedBlobs = closedBlobsOf(await readClosedRoots(readOuter));
    expect(await readLinks(closedBlobsOf(closedBlobs))).toEqual(await readLinks(closedBlobs));
  });
});

describe("the closure of an object, as a closed collection", () => {
  it("has the root of the closure as its one root, and the blobs of the closure", async () => {
    const closure = await Closure.readFrom(readOuter);
    const collection = closedCollectionOf(closure);
    expect(await readLinks(collection)).toEqual({ roots: linksOf(outer), blobs: linksOfOuter });
    expect((await collection.readRoots()).get(closure.root.link)).toBe(closure.root);
  });

  it("gives for a link the blobs of the closure, and none for another blob that the object was read with", async () => {
    const closure = await Closure.readFrom(readInner);
    expect(await readLinksGiven(closedCollectionOf(closure))).toEqual(linksOfInner);
  });

  it("holds what the closed collection read of that root holds", async () => {
    const closure = await Closure.readFrom(readOuter);
    expect(await readLinks(closedCollectionOf(closure))).toEqual(await readLinks(await readClosedRoots(closure.root)));
  });
});
