import {
  AbsentBlob,
  BareLink,
  type Blob,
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
const pointerTo = (link: Link<unknown>) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(pointer.link, { to: new BareLink(link) })));

const text = decodeBlob(new TextEncoder().encode("a plain blob"));
const inner = pointerTo(text.link);
const outer = pointerTo(inner.link);
const elsewhere = pointerTo(pointer.link);
const scope = new ExtendedScope(noBlobs, [outer, inner, text, elsewhere, pointer, schemaRoot]);
const [readOuter, readInner] = [new TaggedObject(outer, scope), new TaggedObject(inner, scope)];

const linksOf = (...blobs: Blob[]) => new Set(blobs.map(({ link }) => link));
const linksOfOuter = linksOf(outer, inner, text, pointer, schemaRoot);
const linksOfInner = linksOf(inner, text, pointer, schemaRoot);

async function readLinks(closed: Closed<Collection<Blob>>) {
  const [roots, blobs] = await Promise.all([closed.readRoots(), closed.readBlobs()]);
  return { roots: new Set(roots.members.keys()), blobs: new Set(blobs.members.keys()) };
}

const readClosedRoots = <T extends Blob>(...roots: T[]) => readClosedCollection(new Collection(roots));

describe("a collection", () => {
  it("holds one member for a link that two of the members given have", () => {
    const { members } = new Collection([readOuter, text, new TaggedObject(outer, noBlobs)]);
    expect(new Set(members.keys())).toEqual(linksOf(outer, text));
  });
});

describe("the closed collection read of roots", () => {
  it("holds the roots, what they link to and theirs in turn, their schemas and the schema root", async () => {
    expect(await readLinks(await readClosedRoots(readOuter))).toEqual({ roots: linksOf(outer), blobs: linksOfOuter });
  });

  it("gives a blob in it for the link, and none for a blob that the roots were read of and do not reach", async () => {
    const closed = await readClosedRoots(readOuter);
    expect(await closed.get(outer.link)).toBe(readOuter);
    expect((await closed.get(text.link))?.bytes).toEqual(text.bytes);
    expect(await closed.get(elsewhere.link)).toBeUndefined();
  });

  it("gives a root for its link as it is given, where another root reaches it", async () => {
    const closed = await readClosedRoots(readOuter, readInner);
    expect(await closed.get(inner.link)).toBe(readInner);
  });

  it("holds the blobs of one read of more roots and not its roots, where the roots added are among its own blobs", async () => {
    const [ofOuter, ofBoth] = [await readClosedRoots(readOuter), await readClosedRoots(readOuter, readInner)];
    expect((await readLinks(ofBoth)).blobs).toEqual((await readLinks(ofOuter)).blobs);
    expect((await readLinks(ofBoth)).roots).toEqual(linksOf(outer, inner));
  });

  it("is refused where an object reached from a root reads no blob for a link, by an error that has the link", async () => {
    const reading = readClosedRoots(new TaggedObject(outer, new ExtendedScope(noBlobs, [inner, pointer, schemaRoot])));
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: text.link });
  });

  it("holds nothing where there are no roots", async () => {
    expect(await readLinks(await readClosedRoots())).toEqual({ roots: new Set(), blobs: new Set() });
  });

  it("holds a root that is no object and nothing more", async () => {
    expect(await readLinks(await readClosedRoots(text))).toEqual({ roots: linksOf(text), blobs: linksOf(text) });
  });

  it("gives a root read by a schema as it is given", async () => {
    const row = encodeObject(pointer, { to: Reference.fromBlob(text) });
    const closed = await readClosedRoots(row);
    expectTypeOf(closed).toEqualTypeOf<Closed<Collection<DataObject<typeof pointer>>>>();
    expect((await closed.readRoots()).members.get(row.link)).toBe(row);
    expect((await readLinks(closed)).blobs).toEqual(linksOf(row, text, pointer, schemaRoot));
  });
});

describe("a closed collection split by its roots", () => {
  it("gives for each root the closed collection of that root alone", async () => {
    const parts = await splitClosedCollection(await readClosedRoots(readOuter, readInner));
    expect(await Promise.all(parts.map(readLinks))).toEqual([
      { roots: linksOf(outer), blobs: linksOfOuter },
      { roots: linksOf(inner), blobs: linksOfInner },
    ]);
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

  it("give a blob that any of them holds for the link", async () => {
    const merged = mergeClosedCollections([await readClosedRoots(text), await readClosedRoots(readInner)]);
    expect(await merged.get(inner.link)).toBe(readInner);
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

  it("are the same taken of themselves", async () => {
    const closedBlobs = closedBlobsOf(await readClosedRoots(readOuter));
    expect(await readLinks(closedBlobsOf(closedBlobs))).toEqual(await readLinks(closedBlobs));
  });
});

describe("the closure of an object, as a closed collection", () => {
  it("has the root of the closure as its one root, and the blobs of the closure", async () => {
    const closure = await Closure.readFrom(readOuter);
    const closed = closedCollectionOf(closure);
    expect(await readLinks(closed)).toEqual({ roots: linksOf(outer), blobs: linksOfOuter });
    expect((await closed.readRoots()).members.get(closure.root.link)).toBe(closure.root);
  });

  it("holds what the closed collection read of that root holds", async () => {
    const closure = await Closure.readFrom(readOuter);
    expect(await readLinks(closedCollectionOf(closure))).toEqual(await readLinks(await readClosedRoots(closure.root)));
  });
});
