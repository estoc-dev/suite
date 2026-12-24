import {
  AbsentBlob,
  Blob,
  DataObject,
  ExtendedScope,
  encodeObject,
  Reference,
  type Scope,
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
const image = new Blob(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const root = encodeObject(links, {
  links: [Reference.fromBlob(alice), Reference.fromBlob(hello), Reference.fromBlob(image)],
});

describe("a bundle", () => {
  it("gives blobs of several kinds back together", () => {
    const bundle = decodeBundle(encodeBundle(root.link, [root, alice, hello, image]));
    expect(bundle.blobs.map(({ bytes }) => bytes)).toEqual([root, alice, hello, image].map(({ bytes }) => bytes));
  });

  it("gives its root over a scope as one that reads what it links to of the blobs after it, and of the scope what they leave out", async () => {
    const bundle = decodeBundle(encodeBundle(root.link, [root, hello, image]));
    const read = bundle.rootOver(new ExtendedScope(noBlobs, [alice]));
    expect((await read.readLinkedBlob(image.link)).bytes).toEqual(image.bytes);
    const note = await read.readLinkedBlob(hello.link);
    expect(note).toBeInstanceOf(TaggedObject);
    expect(note.bytes).toEqual(hello.bytes);
    expect((await read.readLinkedBlob(alice.link)).bytes).toEqual(alice.bytes);
    await expect(bundle.rootOver(noBlobs).readLinkedBlob(alice.link)).rejects.toThrow(AbsentBlob);
  });

  it("gives an object back as a blob that reads as an object of its schema and not of another", async () => {
    const bundle = decodeBundle(encodeBundle(root.link, [root, hello]));
    const object = await bundle.rootOver(noBlobs).readLinkedBlob(hello.link);
    assert.instanceOf(object, TaggedObject);
    expect(new DataObject(object, note).data).toEqual(hello.data);
    expect(() => new DataObject(object, links)).toThrow(`not to ${links.link}`);
  });
});
