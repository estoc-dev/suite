import { type Blob, decodeBlob, encodeObject, setOf } from "@estoc/object";
import { link, schema, set } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  type Closed,
  Collection,
  computeCollectionName,
  mergeClosedCollections,
  readClosedCollection,
} from "../src/index.ts";

const pointer = schema("Pointer", { to: link() });
const pointerTo = (linked: Blob) => encodeObject(pointer, { to: linked });

const text = decodeBlob(new TextEncoder().encode("a plain blob"));
const inner = pointerTo(text);
const outer = pointerTo(inner);
const elsewhere = pointerTo(pointer);

const nameOf = (...roots: Blob[]) => computeCollectionName(roots.map(({ link }) => link));
const readNameOf = async (collection: Closed<Collection<Blob>>) => nameOf(...(await collection.readRoots()));
const readClosedRoots = (...roots: Blob[]) => readClosedCollection(new Collection(roots));
const linksOf = (blobs: Iterable<Blob>) => new Set(Array.from(blobs, ({ link }) => link));

describe("the name of a closed collection", () => {
  it.for([
    ["no root", []],
    ["one root", [outer]],
    ["several roots, a plain blob among them", [outer, inner, text]],
  ] as const)("is the link of the object that has its roots as a set, where it has %s", ([, roots]) => {
    const closedCollection = schema("Closed Collection", { roots: set(link()) });
    expect(nameOf(...roots)).toBe(encodeObject(closedCollection, { roots: setOf<Blob>(roots) }).link);
  });

  it("is the same in whichever order its roots are given, and however often each is", () => {
    expect(nameOf(elsewhere, outer, inner, outer)).toBe(nameOf(inner, outer, elsewhere));
  });

  it("is another once an object that it holds becomes a root, though it holds the same blobs", async () => {
    const [ofOuter, ofBoth] = [await readClosedRoots(outer), await readClosedRoots(outer, inner)];
    expect(linksOf(await ofBoth.readBlobs())).toEqual(linksOf(await ofOuter.readBlobs()));
    expect(await readNameOf(ofBoth)).not.toBe(await readNameOf(ofOuter));
  });

  it("is that of all the roots once merged, in whichever order and groups", async () => {
    const [ofOuter, ofInner, ofBoth] = [
      await readClosedRoots(outer),
      await readClosedRoots(inner),
      await readClosedRoots(elsewhere, inner),
    ];
    const merged = [
      mergeClosedCollections([ofOuter, ofInner, ofBoth]),
      mergeClosedCollections([ofBoth, ofOuter]),
      mergeClosedCollections([mergeClosedCollections([ofBoth, ofInner]), ofOuter]),
      mergeClosedCollections([ofInner, mergeClosedCollections([ofOuter, ofBoth]), ofOuter]),
    ];
    for (const collection of merged) expect(await readNameOf(collection)).toBe(nameOf(outer, inner, elsewhere));
  });
});
