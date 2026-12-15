import { Blob, DataObject, encodeObject, LinkValue } from "@estoc/object";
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
  links: [new LinkValue(alice.link), new LinkValue(hello.link), new LinkValue(image.link)],
});

describe("a bundle", () => {
  it("gives blobs of several kinds back by their links together", () => {
    const bundle = decodeBundle(encodeBundle(root.link, [root, alice, hello, image]));
    expect([alice.link, hello.link, image.link].map((link) => bundle.get(link)?.bytes)).toEqual(
      [alice, hello, image].map(({ bytes }) => bytes),
    );
  });

  it("gives an object back as a blob that does not read as an object of another schema", () => {
    const bundle = decodeBundle(encodeBundle(root.link, [root, hello]));
    const blob = bundle.get(hello.link);
    assert.exists(blob);
    // @ts-expect-error: the blob is typed as that of a Note, but the schema is Links.
    expect(() => new DataObject(blob, links)).toThrow();
  });
});
