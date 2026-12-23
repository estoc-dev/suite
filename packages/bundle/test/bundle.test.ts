import { AbsentBlob, Blob, DataObject, encodeObject, Reference, TaggedObject } from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { decodeBundle, encodeBundle } from "../src/index.ts";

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
  it("gives blobs of several kinds back by their links together", async () => {
    const bundle = decodeBundle(encodeBundle(root.link, [root, alice, hello, image]));
    const blobs = await Promise.all([alice.link, hello.link, image.link].map((link) => bundle.get(link)));
    expect(blobs.map((blob) => blob?.bytes)).toEqual([alice, hello, image].map(({ bytes }) => bytes));
  });

  it("has a root that reads what it links to of the blobs after it, and not what they leave out", async () => {
    const { root: read } = decodeBundle(encodeBundle(root.link, [root, hello, image]));
    expect((await read.readLinkedBlob(image.link)).bytes).toEqual(image.bytes);
    const note = await read.readLinkedBlob(hello.link);
    expect(note).toBeInstanceOf(TaggedObject);
    expect(note.bytes).toEqual(hello.bytes);
    await expect(read.readLinkedBlob(alice.link)).rejects.toThrow(AbsentBlob);
  });

  it("gives an object back as a blob that reads as an object of its schema and not of another", async () => {
    const bundle = decodeBundle(encodeBundle(root.link, [root, hello]));
    const blob = await bundle.get(hello.link);
    assert.exists(blob);
    const object = new TaggedObject(blob, bundle);
    expect(new DataObject(object, note).data).toEqual(hello.data);
    expect(() => new DataObject(object, links)).toThrow(`not to ${links.link}`);
  });
});
