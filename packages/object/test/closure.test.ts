import { hexToBytes } from "@noble/hashes/utils.js";
import { assert, describe, expect, expectTypeOf, it } from "vitest";
import {
  AbsentBlob,
  BareLink,
  Blob,
  Closure,
  type DataObject,
  encodeObject,
  encodeSchema,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  schemaRoot,
  setOf,
  TaggedObject,
} from "../src/index.ts";

const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
const pair = encodeSchema({ title: "Pair", fields: { a: { type: "link" }, b: { type: "link" } } });
const group = encodeSchema({ title: "Group", fields: { members: { type: "set", items: { type: "link" } } } });
const pointerTo = (link: Link<unknown>) =>
  new Blob(objectFormat.encode(new ObjectValue(pointer.link, { to: new BareLink(link) })));
const readerOf = (...blobs: Blob[]) => new Map(blobs.map((blob) => [blob.link, blob] as const));

const elsewhere = pointerTo(pointer.link);
const text = new Blob(new TextEncoder().encode(`see ${elsewhere.link}`));
const inner = pointerTo(text.link);
const outer = pointerTo(inner.link);
const reader = readerOf(outer, inner, text, elsewhere, pointer, schemaRoot);
const readOuter = new TaggedObject(outer, reader);
const linksOfOuter = new Set([outer, inner, text, pointer, schemaRoot].map(({ link }) => link));

describe("the closure of an object", () => {
  it("holds the object, what it links to and theirs in turn, its schema and the schema root", async () => {
    const closure = await Closure.readFrom(readOuter);
    expect(closure.root).toBe(readOuter);
    expect(new Set(closure.blobs.keys())).toEqual(linksOfOuter);
  });

  it("gives a blob in it for the link, and none for a blob outside it that the object was read of", async () => {
    const closure = await Closure.readFrom(readOuter);
    expect(closure.get(text.link)?.bytes).toEqual(text.bytes);
    expect(closure.get(elsewhere.link)).toBeUndefined();
  });

  it("follows the links of an object whose data is not a map", async () => {
    // why: written out by hand, as nothing in the package writes data that is not a map of fields.
    const linkHex = (link: Link<unknown>) => `da656f66215820${link.slice("sha256:".length)}`;
    const listing = new Blob(hexToBytes(`da656f663f82${linkHex(pointer.link)}81${linkHex(inner.link)}`));
    const closure = await Closure.readFrom(new TaggedObject(listing, reader));
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([listing, inner, text, pointer, schemaRoot].map(({ link }) => link)),
    );
  });

  it("is refused where the object reads no blob for a link in it, by an error that has the link", async () => {
    const reading = Closure.readFrom(new TaggedObject(outer, readerOf(pointer, schemaRoot)));
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: inner.link });
  });

  it("requires more than its public members to satisfy the compiler", () => {
    expectTypeOf<Pick<Closure<TaggedObject>, keyof Closure<TaggedObject>>>().not.toExtend<Closure<TaggedObject>>();
  });

  it("of a data object is, to the compiler, a closure of a tagged object", () => {
    expectTypeOf<Closure<DataObject>>().toExtend<Closure<TaggedObject>>();
  });
});

describe("the closure read of an object", () => {
  const pointerHolding = (blob: Blob) => encodeObject(pointer, { to: new LinkValue(blob) });
  const heldOuter = pointerHolding(pointerHolding(text));
  const readingNothing = (object: Blob) => new TaggedObject(object, readerOf());

  it("holds what an object read of those blobs holds, where the links of the object are made of blobs", async () => {
    const closure = await Closure.readFrom(heldOuter);
    expect(closure.root).toBe(heldOuter);
    expect(new Set(closure.blobs.keys())).toEqual(linksOfOuter);
  });

  const closuresOfOuter = {
    "read of an object": () => Closure.readFrom(readOuter),
    "made of bytes": async () =>
      new Closure(
        readOuter,
        [inner, text, pointer, schemaRoot].map(({ bytes }) => new Blob(bytes)),
      ),
    "made of objects read of what holds more than the closure": async () =>
      new Closure(readOuter, [new TaggedObject(inner, reader), text, pointer, schemaRoot]),
  };

  describe.for(Object.entries(closuresOfOuter))("%s", ([, closureOfOuter]) => {
    it("holds each object as one that reads what it links to", async () => {
      const closure = await closureOfOuter();
      const innerHeld = closure.blobs.get(inner.link);
      assert.instanceOf(innerHeld, TaggedObject);
      expect(closure.get(inner.link)).toBe(innerHeld);
      expect((await innerHeld.readLinkedBlob(text.link)).bytes).toEqual(text.bytes);
    });
  });

  it("holds each object as one that reads the closure, and not what the object was read of", async () => {
    const closingReader = readerOf(...reader.values());
    const closure = await Closure.readFrom(new TaggedObject(outer, closingReader));
    closingReader.clear();
    const outerHeld = closure.blobs.get(outer.link);
    assert.instanceOf(outerHeld, TaggedObject);
    const innerHeld = await outerHeld.readLinkedBlob(inner.link);
    assert.instanceOf(innerHeld, TaggedObject);
    expect((await innerHeld.readLinkedBlob(text.link)).bytes).toEqual(text.bytes);
  });

  it("holds a blob that one of two paths to an object gives", async () => {
    const holdingText = pointerHolding(text);
    const closure = await Closure.readFrom(
      encodeObject(pair, {
        a: new LinkValue(readingNothing(holdingText)),
        b: new LinkValue(pointerHolding(holdingText)),
      }),
    );
    expect(closure.blobs.has(text.link)).toBe(true);
  });

  const [left, right] = [new Blob(Uint8Array.of(1)), new Blob(Uint8Array.of(2))];
  const objectWithBoth = encodeObject(pair, { a: new LinkValue(left), b: new LinkValue(right) });
  const objectWithLeft = new TaggedObject(objectWithBoth, readerOf(left, pair, schemaRoot));
  const objectWithRight = new TaggedObject(objectWithBoth, readerOf(right, pair, schemaRoot));

  it.each([
    ["first", (withText: Blob, withNothing: Blob) => ({ a: new LinkValue(withText), b: new LinkValue(withNothing) })],
    ["last", (withText: Blob, withNothing: Blob) => ({ a: new LinkValue(withNothing), b: new LinkValue(withText) })],
  ])("holds a blob that two objects link to, where the object linked %s reads it", async (_, dataOf) => {
    const objectWithNothing = readingNothing(encodeObject(pair, { a: new LinkValue(text), b: new LinkValue(text) }));
    const closure = await Closure.readFrom(encodeObject(pair, dataOf(pointerHolding(text), objectWithNothing)));
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([closure.root, inner, objectWithNothing, text, pointer, pair, schemaRoot].map(({ link }) => link)),
    );
  });

  it("holds the blobs that two objects of one link each read one of", async () => {
    const closure = await Closure.readFrom(
      encodeObject(pair, { a: new LinkValue(objectWithLeft), b: new LinkValue(objectWithRight) }),
    );
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([closure.root, objectWithBoth, left, right, pair, schemaRoot].map(({ link }) => link)),
    );
  });

  describe("where a set is given two members of one link", () => {
    const groupOf = (...members: Blob[]) =>
      encodeObject(group, { members: setOf(members.map((member) => new LinkValue(member))) });
    const linksOfWhole = new Set(
      [groupOf(objectWithBoth), objectWithBoth, left, right, group, pair, schemaRoot].map(({ link }) => link),
    );

    it.each([
      ["each reads one of the two blobs they link to", [objectWithLeft, objectWithRight]],
      ["one reads both blobs and the other one of them", [objectWithBoth, objectWithLeft]],
      ["one reads both blobs and the other none", [objectWithBoth, readingNothing(objectWithBoth)]],
    ])("holds one member, and the blobs that either member reads in either order, where %s", async (_, members) => {
      for (const root of [groupOf(...members), groupOf(...members.toReversed())]) {
        expect(root.data.members).toHaveLength(1);
        expect(new Set((await Closure.readFrom(root)).blobs.keys())).toEqual(linksOfWhole);
      }
    });

    it("is refused where neither member reads a blob", async () => {
      const reading = Closure.readFrom(groupOf(objectWithLeft, readingNothing(objectWithLeft)));
      await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
      await expect(reading).rejects.toMatchObject({ link: right.link });
    });
  });

  it("of a data object is, to the compiler, a closure of that data object", () => {
    expectTypeOf(Closure.readFrom(heldOuter)).toEqualTypeOf<Promise<Closure<typeof heldOuter>>>();
  });
});

describe("a closure made of an object and blobs at hand", () => {
  it("holds those the object links to and theirs in turn, and leaves out the rest", () => {
    const closure = new Closure(readOuter, reader.values());
    expect(new Set(closure.blobs.keys())).toEqual(linksOfOuter);
  });

  it("is refused where the blobs leave out one in the closure, by an error that has its link", () => {
    const making = () => new Closure(readOuter, [outer, text, pointer, schemaRoot]);
    expect(making).toThrow(AbsentBlob);
    expect(making).toThrow(expect.objectContaining({ link: inner.link }));
  });

  it("of a data object is, to the compiler, a closure of that data object", () => {
    const held = encodeObject(pointer, { to: new LinkValue(text) });
    expectTypeOf(new Closure(held, [text, pointer, schemaRoot])).toEqualTypeOf<Closure<typeof held>>();
  });
});
