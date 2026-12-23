import { hexToBytes } from "@noble/hashes/utils.js";
import { assert, describe, expect, expectTypeOf, it } from "vitest";
import {
  AbsentBlob,
  BareLink,
  Blob,
  Closure,
  DecodedObject,
  encodeObject,
  encodeSchema,
  GivenBlobs,
  type Link,
  ObjectValue,
  objectFormat,
  type Reader,
  Reference,
  readReachedBlobs,
  schemaRoot,
  setOf,
  TaggedObject,
} from "../src/index.ts";

const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
const pair = encodeSchema({ title: "Pair", fields: { a: { type: "link" }, b: { type: "link" } } });
const group = encodeSchema({ title: "Group", fields: { members: { type: "set", items: { type: "link" } } } });
const pointerTo = (link: Link<unknown>) =>
  new Blob(objectFormat.encode(new ObjectValue(pointer.link, { to: new BareLink(link) })));
const readerOf = (...blobs: Blob[]) => new GivenBlobs(blobs);

const elsewhere = pointerTo(pointer.link);
const text = new Blob(new TextEncoder().encode(`see ${elsewhere.link}`));
const inner = pointerTo(text.link);
const outer = pointerTo(inner.link);
const blobsRead = [outer, inner, text, elsewhere, pointer, schemaRoot];
const reader = readerOf(...blobsRead);
const readOuter = new TaggedObject(outer, reader);
const linksOfOuter = new Set([outer, inner, text, pointer, schemaRoot].map(({ link }) => link));

describe("the closure of an object", () => {
  it("holds the object, what it links to and theirs in turn, its schema and the schema root", async () => {
    const closure = await Closure.readFrom(readOuter);
    expect(closure.root.link).toBe(outer.link);
    expect(await closure.get(outer.link)).toBe(closure.root);
    expect(new Set(closure.blobs.keys())).toEqual(linksOfOuter);
  });

  it("gives a blob in it for the link, and none for a blob outside it that the object was read of", async () => {
    const closure = await Closure.readFrom(readOuter);
    expect((await closure.get(text.link))?.bytes).toEqual(text.bytes);
    expect(await closure.get(elsewhere.link)).toBeUndefined();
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

  it("is refused where an object in it reads no blob for a link, by an error that has the link and that object", async () => {
    const reading = Closure.readFrom(new TaggedObject(outer, readerOf(inner, pointer, schemaRoot)));
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: text.link, linkingObject: inner.link });
  });

  it("requires more than its public members to satisfy the compiler", () => {
    expectTypeOf<Pick<Closure, keyof Closure>>().not.toExtend<Closure>();
  });
});

describe("the closure read of an object", () => {
  const pointerHolding = (blob: Blob) => encodeObject(pointer, { to: Reference.fromBlob(blob) });
  const heldOuter = pointerHolding(pointerHolding(text));
  const readingNothing = (object: Blob) => new TaggedObject(object, readerOf());

  it("holds what an object read of those blobs holds, where the links of the object are made of blobs", async () => {
    const closure = await Closure.readFrom(heldOuter);
    expect(closure.root.link).toBe(heldOuter.link);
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
      expect(await closure.get(inner.link)).toBe(innerHeld);
      expect((await innerHeld.readLinkedBlob(text.link)).bytes).toEqual(text.bytes);
    });
  });

  it("gives its root as one that reads the closure, and not what the object was read of", async () => {
    let isClosed = false;
    const closingReader: Reader = { get: async (link) => (isClosed ? undefined : reader.get(link)) };
    const closure = await Closure.readFrom(new TaggedObject(outer, closingReader));
    isClosed = true;
    const innerHeld = await closure.root.readLinkedBlob(inner.link);
    assert.instanceOf(innerHeld, TaggedObject);
    expect((await innerHeld.readLinkedBlob(text.link)).bytes).toEqual(text.bytes);
  });

  it("holds a blob that one of two paths to an object gives", async () => {
    const holdingText = pointerHolding(text);
    const closure = await Closure.readFrom(
      encodeObject(pair, {
        a: Reference.fromBlob(readingNothing(holdingText)),
        b: Reference.fromBlob(pointerHolding(holdingText)),
      }),
    );
    expect(closure.blobs.has(text.link)).toBe(true);
  });

  const [left, right] = [new Blob(Uint8Array.of(1)), new Blob(Uint8Array.of(2))];
  const objectWithBoth = encodeObject(pair, { a: Reference.fromBlob(left), b: Reference.fromBlob(right) });
  const objectWithLeft = new TaggedObject(objectWithBoth, readerOf(left, pair, schemaRoot));
  const objectWithRight = new TaggedObject(objectWithBoth, readerOf(right, pair, schemaRoot));

  it.each([
    [
      "first",
      (withText: Blob, withNothing: Blob) => ({ a: Reference.fromBlob(withText), b: Reference.fromBlob(withNothing) }),
    ],
    [
      "last",
      (withText: Blob, withNothing: Blob) => ({ a: Reference.fromBlob(withNothing), b: Reference.fromBlob(withText) }),
    ],
  ])("holds a blob that two objects link to, where the object linked %s reads it", async (_, dataOf) => {
    const objectWithNothing = readingNothing(
      encodeObject(pair, { a: Reference.fromBlob(text), b: Reference.fromBlob(text) }),
    );
    const closure = await Closure.readFrom(encodeObject(pair, dataOf(pointerHolding(text), objectWithNothing)));
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([closure.root, inner, objectWithNothing, text, pointer, pair, schemaRoot].map(({ link }) => link)),
    );
  });

  it("holds the blobs that two objects of one link each read one of", async () => {
    const closure = await Closure.readFrom(
      encodeObject(pair, { a: Reference.fromBlob(objectWithLeft), b: Reference.fromBlob(objectWithRight) }),
    );
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([closure.root, objectWithBoth, left, right, pair, schemaRoot].map(({ link }) => link)),
    );
  });

  describe("where a set is given two members of one link", () => {
    const groupOf = (...members: Blob[]) =>
      encodeObject(group, { members: setOf(members.map((member) => Reference.fromBlob(member))) });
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
});

describe("the blobs reached from an object", () => {
  const linksOf = (blobs: Blob[]) => new Set(blobs.map(({ link }) => link));

  it("are those of its closure where no link is left out", async () => {
    expect(linksOf(await readReachedBlobs(readOuter))).toEqual(linksOfOuter);
  });

  it("leave out a link that is left out, and what is reached by it alone", async () => {
    const reachedBlobs = await readReachedBlobs(readOuter, (link) => link === inner.link);
    expect(linksOf(reachedBlobs)).toEqual(linksOf([outer, pointer, schemaRoot]));
  });

  it("hold what another path reaches behind a link that is left out", async () => {
    const both = new Blob(
      objectFormat.encode(new ObjectValue(pair.link, { a: new BareLink(inner.link), b: new BareLink(text.link) })),
    );
    const reachedBlobs = await readReachedBlobs(
      new TaggedObject(both, readerOf(...blobsRead, pair)),
      (link) => link === inner.link,
    );
    expect(linksOf(reachedBlobs)).toEqual(linksOf([both, text, pair, schemaRoot]));
  });
});

describe("a closure made of an object and blobs at hand", () => {
  it("holds those the object links to and theirs in turn, and leaves out the rest", () => {
    const closure = new Closure(readOuter, blobsRead);
    expect(new Set(closure.blobs.keys())).toEqual(linksOfOuter);
  });

  it("is refused where the blobs leave out one in the closure, by an error that has its link", () => {
    const making = () => new Closure(readOuter, [outer, text, pointer, schemaRoot]);
    expect(making).toThrow(AbsentBlob);
    expect(making).toThrow(expect.objectContaining({ link: inner.link }));
  });

  it("gives its root as one that reads the blobs at hand, where the object reads none of them", async () => {
    const { root } = new Closure(new TaggedObject(outer, readerOf()), blobsRead);
    expect((await root.readLinkedBlob(inner.link)).bytes).toEqual(inner.bytes);
  });

  describe("where the object is decoded and bound to no reader", () => {
    const decodedOuter = new DecodedObject(outer);

    it("gives its root as one that reads the blobs at hand", async () => {
      const { root } = new Closure(decodedOuter, blobsRead);
      expect((await root.readLinkedBlob(inner.link)).bytes).toEqual(inner.bytes);
    });

    it("is refused where the blobs leave out one in the closure, by an error that has its link", () => {
      const making = () => new Closure(decodedOuter, [outer, text, pointer, schemaRoot]);
      expect(making).toThrow(expect.objectContaining({ name: "AbsentBlob", link: inner.link }));
    });
  });
});
