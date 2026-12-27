import {
  AbsentLinkedBlob,
  Closure,
  DataObject,
  DecodedObject,
  decodeBlob,
  emptyScope,
  encodeObject,
  Reference,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { decodeBundle, encodeBundle } from "../src/index.ts";

const note = schema("Note", { text: string() });
const card = schema("Card", { name: string() });
const links = schema("Links", { links: array(link()) });
const hello = encodeObject(note, { text: "hello" });
const alice = encodeObject(card, { name: "Alice" });
const image = decodeBlob(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const root = encodeObject(links, {
  links: [Reference.fromBlob(alice), Reference.fromBlob(hello), Reference.fromBlob(image)],
});

describe("a bundle", () => {
  it("gives blobs of several kinds back together", () => {
    const bundle = decodeBundle(encodeBundle(root.link, [root, alice, hello, image]));
    expect(bundle.blobs.map(({ bytes }) => bytes)).toEqual([root, alice, hello, image].map(({ bytes }) => bytes));
  });

  it("reads its root over a scope as one that reads its closure, of the blobs after it and of the scope what they leave out", async () => {
    const bundle = decodeBundle(encodeBundle(root.link, [root, hello, image]));
    const leftOut = [alice, card, links, note, schemaRoot];
    const read = await bundle.readRootOver(await emptyScope.readExtended(leftOut));
    expect((await read.readLinkedBlob(image.link)).bytes).toEqual(image.bytes);
    const readNote = await read.readLinkedBlob(hello.link);
    expect(readNote).toBeInstanceOf(TaggedObject);
    expect(readNote.bytes).toEqual(hello.bytes);
    expect((await read.readLinkedBlob(alice.link)).bytes).toEqual(alice.bytes);
    expect([...(await Closure.readFrom(read)).blobs.keys()].sort()).toEqual(
      [root, hello, image, ...leftOut].map(({ link }) => link).sort(),
    );
  });

  it("reads no root that links to a blob that neither the blobs after it nor the scope gives", async () => {
    const bundle = decodeBundle(encodeBundle(root.link, [root, hello, image]));
    const withoutAlice = await emptyScope.readExtended([card, links, note, schemaRoot]);
    await expect(bundle.readRootOver(withoutAlice)).rejects.toThrow(new AbsentLinkedBlob(root.link, alice.link));
  });

  it("reads no root that reaches, through the blobs after it, an object that links to a blob that nothing gives", async () => {
    const album = encodeObject(links, { links: [Reference.fromBlob(image)] });
    const shelf = encodeObject(links, { links: [Reference.fromBlob(album)] });
    const bundle = decodeBundle(encodeBundle(shelf.link, [shelf, album, links, schemaRoot]));
    await expect(bundle.readRootOver(emptyScope)).rejects.toThrow(new AbsentLinkedBlob(album.link, image.link));
  });

  it("lists a blob that its root does not reach, and reads a root whose scope is without it", async () => {
    const stray = encodeObject(links, { links: [Reference.fromBlob(image)] });
    const plainRoot = encodeObject(links, { links: [Reference.fromBlob(alice)] });
    const closureBlobs = [plainRoot, alice, card, links, schemaRoot];
    const bundle = decodeBundle(encodeBundle(plainRoot.link, [...closureBlobs, stray]));
    expect(bundle.blobs.map(({ link }) => link)).toContain(stray.link);
    const read = await bundle.readRootOver(emptyScope);
    expect([...(await Closure.readFrom(read)).blobs.keys()].sort()).toEqual(
      closureBlobs.map(({ link }) => link).sort(),
    );
    expect(await read.scope.get(stray.link)).toBeUndefined();
    const shelf = encodeObject(links, { links: [Reference.fromBlob(stray)] });
    await expect(read.scope.readExtended([new DecodedObject(shelf.bytes)])).rejects.toThrow(
      new AbsentLinkedBlob(shelf.link, stray.link),
    );
  });

  it("gives an object back as a blob that reads as an object of its schema and not of another", async () => {
    const closureBlobs = (await Closure.readFrom(root)).blobs.values();
    const bundle = decodeBundle(encodeBundle(root.link, closureBlobs));
    const object = await new Closure(bundle.root, bundle.blobs).root.readLinkedBlob(hello.link);
    assert.instanceOf(object, TaggedObject);
    expect(new DataObject(object, note).data).toEqual(hello.data);
    expect(() => new DataObject(object, links)).toThrow(`not to ${links.link}`);
  });
});
