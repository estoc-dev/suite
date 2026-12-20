import { hexToBytes } from "@noble/hashes/utils.js";
import { assert, describe, expect, expectTypeOf, it } from "vitest";
import {
  AbsentBlob,
  Blob,
  Closure,
  type DataObject,
  encodeObject,
  encodeSchema,
  HeldBlobs,
  type Link,
  LinkValue,
  setOf,
  TaggedObject,
} from "../src/index.ts";

const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
const pair = encodeSchema({ title: "Pair", fields: { a: { type: "link" }, b: { type: "link" } } });
const group = encodeSchema({ title: "Group", fields: { members: { type: "set", items: { type: "link" } } } });
const pointerTo = (link: Link<unknown>) => encodeObject(pointer, { to: new LinkValue(link) });
const readerOf = (...blobs: Blob[]) => new Map(blobs.map((blob) => [blob.link, blob] as const));

const elsewhere = pointerTo(pointer.link);
const text = new Blob(new TextEncoder().encode(`see ${elsewhere.link}`));
const inner = pointerTo(text.link);
const outer = pointerTo(inner.link);
const reader = readerOf(outer, inner, text, elsewhere, ...pointer.blobs);

describe("the closure of an object", () => {
  it("holds the object, what it links to and theirs in turn, its schema and the schema root", async () => {
    const closure = await Closure.readFrom(reader, outer.link);
    expect(closure.root.link).toBe(outer.link);
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([outer, inner, text, ...pointer.blobs].map(({ link }) => link)),
    );
  });

  it("gives a blob in it for the link, and none for a blob the reader holds outside it", async () => {
    const closure = await Closure.readFrom(reader, outer.link);
    expect(closure.get(text.link)?.bytes).toEqual(text.bytes);
    expect(closure.get(elsewhere.link)).toBeUndefined();
  });

  it("follows the links of an object whose data is not a map", async () => {
    // why: written out by hand, as nothing in the package writes data that is not a map of fields.
    const linkHex = (link: Link<unknown>) => `da656f66215820${link.slice("sha256:".length)}`;
    const listing = new Blob(hexToBytes(`da656f663f82${linkHex(pointer.link)}81${linkHex(inner.link)}`));
    const closure = await Closure.readFrom(readerOf(listing, inner, text, ...pointer.blobs), listing.link);
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([listing, inner, text, ...pointer.blobs].map(({ link }) => link)),
    );
  });

  it("is refused for a blob that is not an object", async () => {
    await expect(Closure.readFrom(reader, text.link)).rejects.toThrow(
      `${text.link} is not an object, and only an object has a closure`,
    );
  });

  it("is refused where the reader gives no blob for a link in it, by an error that has the link", async () => {
    const reading = Closure.readFrom(readerOf(outer, ...pointer.blobs), outer.link);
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

  it("holds what `readFrom` reads of a reader that holds those blobs, where the links of the object are made of blobs", async () => {
    const closure = await Closure.readFrom(heldOuter);
    const read = await Closure.readFrom(reader, outer.link);
    expect(closure.root).toBe(heldOuter);
    expect(new Set(closure.blobs.keys())).toEqual(new Set(read.blobs.keys()));
  });

  it("holds what the reader of the object holds of it, where the object is read of a reader", async () => {
    const closure = await Closure.readFrom(new TaggedObject(outer, reader));
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([outer, inner, text, ...pointer.blobs].map(({ link }) => link)),
    );
  });

  const closuresOfOuter = {
    "read of an object": () => Closure.readFrom(new TaggedObject(outer, reader)),
    "read of a reader": () => Closure.readFrom(reader, outer.link),
    "made of blobs that read nothing themselves": async () =>
      new Closure(
        outer,
        [inner, text, ...pointer.blobs].map(({ bytes }) => new Blob(bytes)),
      ),
    "made of objects that read more than the closure": async () =>
      new Closure(outer, [new TaggedObject(inner, reader), text, ...pointer.blobs]),
  };

  describe.for(Object.entries(closuresOfOuter))("%s", ([, closureOfOuter]) => {
    it("holds each object as one that reads what it links to", async () => {
      const closure = await closureOfOuter();
      const innerHeld = closure.blobs.get(inner.link);
      assert.instanceOf(innerHeld, TaggedObject);
      expect(closure.get(inner.link)).toBe(innerHeld);
      expect((await innerHeld.readLinkedBlob(text.link)).bytes).toEqual(text.bytes);
    });

    it("holds each object as one that reads no blob outside the closure", async () => {
      const closure = await closureOfOuter();
      const innerGiven = await new HeldBlobs([new TaggedObject(closure.root, closure)]).get(inner.link);
      assert.instanceOf(innerGiven, TaggedObject);
      expect((await new HeldBlobs([innerGiven]).get(text.link))?.bytes).toEqual(text.bytes);
      expect(await new HeldBlobs([innerGiven]).get(elsewhere.link)).toBeUndefined();
      for (const blob of closure.blobs.values())
        if (blob instanceof TaggedObject) expect(await new HeldBlobs([blob]).get(elsewhere.link)).toBeUndefined();
    });
  });

  it("is refused when no object supplies the linked blob", async () => {
    const reading = Closure.readFrom(pointerHolding(inner));
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: text.link });
  });

  it("holds a blob that one of two paths to an object gives", async () => {
    const holdingText = pointerHolding(text);
    const closure = await Closure.readFrom(
      encodeObject(pair, {
        a: new LinkValue(new Blob(holdingText.bytes)),
        b: new LinkValue(pointerHolding(holdingText)),
      }),
    );
    expect(closure.blobs.has(text.link)).toBe(true);
  });

  it.each([
    ["first", (withText: Blob, withLinkOnly: Blob) => ({ a: new LinkValue(withText), b: new LinkValue(withLinkOnly) })],
    ["last", (withText: Blob, withLinkOnly: Blob) => ({ a: new LinkValue(withLinkOnly), b: new LinkValue(withText) })],
  ])("holds a blob that two objects link to, where the object linked %s holds it", async (_, dataOf) => {
    const objectWithLinkOnly = encodeObject(pair, { a: new LinkValue(text.link), b: new LinkValue(text.link) });
    const closure = await Closure.readFrom(encodeObject(pair, dataOf(pointerHolding(text), objectWithLinkOnly)));
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([closure.root, inner, objectWithLinkOnly, text, ...pointer.blobs, pair].map(({ link }) => link)),
    );
  });

  it("holds the blobs that two objects of one link each hold one of", async () => {
    const [left, right] = [new Blob(Uint8Array.of(1)), new Blob(Uint8Array.of(2))];
    const holdingLeft = encodeObject(pair, { a: new LinkValue(left), b: new LinkValue(right.link) });
    const holdingRight = encodeObject(pair, { a: new LinkValue(left.link), b: new LinkValue(right) });
    const closure = await Closure.readFrom(
      encodeObject(pair, { a: new LinkValue(holdingLeft), b: new LinkValue(holdingRight) }),
    );
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([closure.root, holdingLeft, left, right, ...pair.blobs].map(({ link }) => link)),
    );
  });

  describe("where a set is given two members of one link", () => {
    const [left, right] = [new Blob(Uint8Array.of(1)), new Blob(Uint8Array.of(2))];
    const objectWithBoth = encodeObject(pair, { a: new LinkValue(left), b: new LinkValue(right) });
    const objectWithLeft = encodeObject(pair, { a: new LinkValue(left), b: new LinkValue(right.link) });
    const objectWithRight = encodeObject(pair, { a: new LinkValue(left.link), b: new LinkValue(right) });
    const groupOf = (...members: (Blob | Link<unknown>)[]) =>
      encodeObject(group, { members: setOf(members.map((member) => new LinkValue(member))) });
    const linksOfWhole = new Set(
      [groupOf(objectWithBoth), objectWithBoth, left, right, ...group.blobs, pair].map(({ link }) => link),
    );

    it.each([
      ["each holds one of the two blobs they link to", [objectWithLeft, objectWithRight]],
      ["one holds both blobs and the other one of them", [objectWithBoth, objectWithLeft]],
      ["one holds an object with both blobs and the other is made of the link", [objectWithBoth, objectWithBoth.link]],
    ])("holds one member, and the blobs that either member holds in either order, where %s", async (_, members) => {
      for (const root of [groupOf(...members), groupOf(...members.toReversed())]) {
        expect(root.data.members).toHaveLength(1);
        expect(new Set((await Closure.readFrom(root)).blobs.keys())).toEqual(linksOfWhole);
      }
    });

    it("is refused where neither member holds a blob", async () => {
      const reading = Closure.readFrom(groupOf(objectWithLeft, objectWithLeft.link));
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
    const closure = new Closure(outer, reader.values());
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([outer, inner, text, ...pointer.blobs].map(({ link }) => link)),
    );
  });

  it("holds what `readFrom` reads of a reader that holds those blobs", async () => {
    const closure = new Closure(outer, reader.values());
    const read = await Closure.readFrom(reader, outer.link);
    expect(new Set(closure.blobs.keys())).toEqual(new Set(read.blobs.keys()));
  });

  it("is refused where the blobs leave out one in the closure, by an error that has its link", () => {
    const making = () => new Closure(outer, [outer, text, ...pointer.blobs]);
    expect(making).toThrow(AbsentBlob);
    expect(making).toThrow(expect.objectContaining({ link: inner.link }));
  });

  it("of a data object is, to the compiler, a closure of that data object", () => {
    expectTypeOf(new Closure(outer, reader.values())).toEqualTypeOf<Closure<typeof outer>>();
  });
});
