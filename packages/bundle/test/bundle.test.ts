import {
  AbsentBlob,
  Closure,
  DataObject,
  decodeBlob,
  ExtendedScope,
  encodeObject,
  Reference,
  type Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { decodeBundle, encodeBundle } from "../src/index.ts";

const noBlobs: Scope = { get: async () => undefined };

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

  it("gives its root over a scope as one that reads its closure, of the blobs after it and of the scope what they leave out", async () => {
    const bundle = decodeBundle(encodeBundle(root.link, [root, hello, image]));
    const leftOut = [alice, card, links, note, schemaRoot];
    const read = bundle.rootOver(new ExtendedScope(noBlobs, leftOut));
    expect((await read.readLinkedBlob(image.link)).bytes).toEqual(image.bytes);
    const readNote = await read.readLinkedBlob(hello.link);
    expect(readNote).toBeInstanceOf(TaggedObject);
    expect(readNote.bytes).toEqual(hello.bytes);
    expect((await read.readLinkedBlob(alice.link)).bytes).toEqual(alice.bytes);
    expect([...(await Closure.readFrom(read)).blobs.keys()].sort()).toEqual(
      [root, hello, image, ...leftOut].map(({ link }) => link).sort(),
    );
  });

  it("gives a root that does not read a blob that neither the blobs after it nor the scope holds", async () => {
    const bundle = decodeBundle(encodeBundle(root.link, [root, hello, image]));
    const withoutAlice = new ExtendedScope(noBlobs, [card, links, note, schemaRoot]);
    await expect(bundle.rootOver(withoutAlice).readLinkedBlob(alice.link)).rejects.toThrow(AbsentBlob);
  });

  it("gives a root that reads a blob after it through an object that the scope alone gives", async () => {
    const album = encodeObject(links, { links: [Reference.fromBlob(image)] });
    const shelf = encodeObject(links, { links: [Reference.fromBlob(album)] });
    const bundle = decodeBundle(encodeBundle(shelf.link, [shelf, links, schemaRoot, image]));
    const read = bundle.rootOver(new ExtendedScope(noBlobs, [album]));
    const albumRead = await read.readLinkedBlob(album.link);
    assert.instanceOf(albumRead, TaggedObject);
    expect((await albumRead.readLinkedBlob(image.link)).bytes).toEqual(image.bytes);
    expect([...(await Closure.readFrom(read)).blobs.keys()].sort()).toEqual(
      [shelf, album, image, links, schemaRoot].map(({ link }) => link).sort(),
    );
  });

  it("lists a blob that its root does not reach, and gives a root whose closure is without it", async () => {
    const stray = encodeObject(links, { links: [Reference.fromBlob(image)] });
    const plainRoot = encodeObject(links, { links: [Reference.fromBlob(alice)] });
    const closureBlobs = [plainRoot, alice, card, links, schemaRoot];
    const bundle = decodeBundle(encodeBundle(plainRoot.link, [...closureBlobs, stray]));
    expect(bundle.blobs.map(({ link }) => link)).toContain(stray.link);
    expect([...(await Closure.readFrom(bundle.rootOver(noBlobs))).blobs.keys()].sort()).toEqual(
      closureBlobs.map(({ link }) => link).sort(),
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
