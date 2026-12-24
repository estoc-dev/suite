import {
  BareLink,
  type Blob,
  DecodedObject,
  decodeBlob,
  digestOf,
  type Link,
  ObjectValue,
  objectFormat,
} from "@estoc/object";
import { encode } from "cbor2";
import { describe, expect, it } from "vitest";
import { type Bundle, decodeBundle, encodeBundle } from "../src/index.ts";

const bytesOf = (hex: string) => Uint8Array.from(Buffer.from(hex, "hex"));
const hexOf = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

// why: the objects are made with `objectFormat` alone, with a type that links to plain text rather
// than to a schema, so that the bytes written out below do not turn on how a schema is encoded.
const anything = decodeBlob(new TextEncoder().encode("Anything"));
const hello = new DecodedObject(objectFormat.encode(new ObjectValue(anything.link, { text: "hello" })));
const image = decodeBlob(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const root = new DecodedObject(
  objectFormat.encode(new ObjectValue(anything.link, { links: [new BareLink(hello.link), new BareLink(image.link)] })),
);
const rootLink = root.link;
const text = decodeBlob(new TextEncoder().encode('{"text":"hello"}'));

// why: the files of the tests are written out by hand, in hex, so that they do not turn on the
// writer they test.
const rootHex = hexOf(root.bytes);
const helloHex = hexOf(hello.bytes);
const helloInByteStringHex = `5839${helloHex}`;
const imageHex = `48${hexOf(image.bytes)}`;
const rootInByteStringHex = `5883${rootHex}`;
const decodeHex = (hex: string) => decodeBundle(bytesOf(hex));
const blobIn = (bundle: Bundle, link: Link<unknown>) => bundle.blobs.find((blob) => blob.link === link);
const linkHexOf = (link: Link<unknown>) => `da656f66215820${hexOf(digestOf(link))}`;
const objectHexHolding = (dataHex: string) => `da656f663f82${linkHexOf(anything.link)}${dataHex}`;

describe("the file of a bundle", () => {
  it("is the bytes of its root, then each object as its bytes and each other blob as a byte string", () => {
    expect(hello.bytes).toHaveLength(0x39);
    expect(root.bytes).toHaveLength(0x83);
    expect(hexOf(encodeBundle(rootLink, [root, hello, image]))).toBe(`${rootHex}${helloHex}${imageHex}`);
  });

  it("reads back the same", async () => {
    const bundle = decodeBundle(encodeBundle(rootLink, [root, hello, image, anything]));
    expect(bundle.root).toEqual(root);
    expect(bundle.root.link).toBe(rootLink);
    expect(bundle.root.type).toBe(anything.link);
    expect(bundle.blobs).toEqual([root, hello, image, anything]);
  });

  it("that carries no blob after its root is the bytes of that root, with its link", () => {
    const file = encodeBundle(rootLink, [root]);
    expect(file).toEqual(root.bytes);
    expect(decodeBundle(file).root.link).toBe(rootLink);
    expect(decodeBundle(file).blobs).toEqual([root]);
  });

  it.each<[number, string]>([
    [0, "40"],
    [23, "57"],
    [24, "5818"],
    [255, "58ff"],
    [256, "590100"],
    [65535, "59ffff"],
    [65536, "5a00010000"],
  ])("writes a blob of %i bytes under the shortest head, and reads it back", async (length, head) => {
    const blob = decodeBlob(new Uint8Array(length).fill(7));
    const file = encodeBundle(rootLink, [root, blob]);
    expect(hexOf(file.subarray(0, root.bytes.length + head.length / 2))).toBe(`${rootHex}${head}`);
    expect(file).toHaveLength(root.bytes.length + head.length / 2 + length);
    expect(blobIn(decodeBundle(file), blob.link)).toEqual(blob);
  });

  it("is written with its root first, wherever it is among the blobs", () => {
    expect(hexOf(encodeBundle(rootLink, [hello, root, image]))).toBe(`${rootHex}${helloHex}${imageHex}`);
  });

  it("is written with a blob given twice, its root among them, once", () => {
    expect(hexOf(encodeBundle(rootLink, [root, hello, root, image, decodeBlob(hello.bytes.slice())]))).toBe(
      `${rootHex}${helloHex}${imageHex}`,
    );
  });

  it("is not written when the blobs do not hold its root", () => {
    expect(() => encodeBundle(rootLink, [hello, image])).toThrow(`${rootLink} is not among them`);
  });

  it("reads with its blobs in any order", () => {
    const bundle = decodeHex(`${rootHex}${imageHex}${helloHex}`);
    expect(bundle.root.link).toBe(rootLink);
    expect(bundle.blobs).toEqual([root, image, hello]);
  });

  it("reads an object after its root that is in a byte string as the same object", () => {
    const bundle = decodeHex(`${rootHex}${helloInByteStringHex}${imageHex}`);
    expect(bundle.blobs).toEqual([root, hello, image]);
    expect(blobIn(bundle, hello.link)).toBeInstanceOf(DecodedObject);
  });

  it("reads without blobs its root links to, which it does not hold", () => {
    const bundle = decodeHex(`${rootHex}${helloHex}`);
    expect(bundle.blobs).toEqual([root, hello]);
  });

  it.each<[string, Blob]>([
    ["text", text],
    ["an object cut short", decodeBlob(hello.bytes.slice(0, -1))],
    ["an array under the tag of an object that is none", decodeBlob(bytesOf("da656f663f80"))],
  ])("keeps a blob after its root that is no object, %s, in a byte string, as the blob it is written of", (_, blob) => {
    const file = encodeBundle(rootLink, [root, blob]);
    expect(hexOf(file)).toBe(`${rootHex}${hexOf(encode(blob.bytes))}`);
    expect(blobIn(decodeBundle(file), blob.link)).toEqual(blob);
  });

  it.each<[string, string, string | RegExp]>([
    ["no bytes", "", "the root of a bundle is an object, and the file holds none"],
    ["a root that is undefined", "f7", /^the root of a bundle is an object$/],
    ["a root that is JSON", hexOf(text.bytes), /the bytes are not a CBOR sequence/],
    ["a root that is a map under no tag", "a0", /the root of a bundle is an object/],
    ["a root that is a byte string, as a blob is", helloInByteStringHex, /the root of a bundle is an object/],
    ["a root cut short", rootHex.slice(0, -2), /the bytes are not a CBOR sequence/],
    [
      "a root whose array of indefinite length has no break",
      `da656f663f9f${rootHex.slice(12)}`,
      /the bytes are not a CBOR sequence/,
    ],
    [
      "a root cut short in the last item of its array",
      objectHexHolding("82011901"),
      /the bytes are not a CBOR sequence/,
    ],
    [
      "a root whose map of indefinite length ends after a key, with the blob it would link to",
      `${objectHexHolding(`bf${linkHexOf(image.link)}ff`)}${imageHex}`,
      /the bytes are not a CBOR sequence/,
    ],
    ["a blob twice", `${rootHex}${imageHex}${helloHex}${imageHex}`, `holds the blob ${image.link} twice`],
    ["an object twice", `${rootHex}${helloHex}${imageHex}${helloHex}`, `holds the blob ${hello.link} twice`],
    [
      "an object twice, once in a byte string",
      `${rootHex}${helloHex}${helloInByteStringHex}`,
      `holds the blob ${hello.link} twice`,
    ],
    ["its root again", `${rootHex}${rootHex}`, `holds the blob ${rootLink} twice`],
    ["its root again in a byte string", `${rootHex}${rootInByteStringHex}`, `holds the blob ${rootLink} twice`],
    [
      "a blob whose length runs past the end of the file",
      `${rootHex}49${hexOf(image.bytes)}`,
      /the bytes are not a CBOR sequence/,
    ],
    ["a blob cut short in its head", `${rootHex}58`, /the bytes are not a CBOR sequence/],
    ["an array under the tag of an object that is none", `${rootHex}da656f663f80`, /is a byte string/],
    ["a string after the root", `${rootHex}6568656c6c6f`, /is a byte string/],
    ["an integer after the root", `${rootHex}00`, /is a byte string/],
    ["an array of blobs after the root", `${rootHex}81${imageHex}`, /is a byte string/],
    ["a blob under a tag", `${rootHex}d82a${imageHex}`, /is a byte string/],
  ])("is refused with %s", (_, hex, reason) => {
    expect(() => decodeHex(hex)).toThrow(reason);
  });

  it.each([
    ["a longer head", `5808${hexOf(image.bytes)}`],
    ["chunks", `5f${imageHex}ff`],
  ])("reads a blob written in %s as the bytes of its string", async (_, blobHex) => {
    expect(blobIn(decodeHex(`${rootHex}${blobHex}`), image.link)).toEqual(image);
  });

  it.each([
    ["a half float at its end", (link: string) => `82${link}f93c00`],
    ["an array of indefinite length", (link: string) => `9f${link}ff`],
    ["an integer in a longer head", (link: string) => `821801${link}`],
    ["an integer equal to 2^53", (link: string) => `821b0020000000000000${link}`],
  ])("reads back a root whose data is %s, as it is written, with its blobs", async (_, dataHex) => {
    const writtenRoot = new DecodedObject(bytesOf(objectHexHolding(dataHex(linkHexOf(image.link)))));
    expect(writtenRoot.links).toEqual([anything.link, image.link]);
    const bundle = decodeBundle(encodeBundle(writtenRoot.link, [writtenRoot, image]));
    expect(bundle.root).toEqual(writtenRoot);
    expect(bundle.root.links).toEqual([anything.link, image.link]);
    expect(blobIn(bundle, image.link)).toEqual(image);
  });

  it.each<[string, Blob]>([
    ["bytes that are no object", image],
    ["text", text],
    ["a file that carries a blob", decodeBlob(bytesOf(`${rootHex}${imageHex}`))],
  ])("is not written with %s as its root", (_, blob) => {
    expect(() => encodeBundle(blob.link, [blob, hello])).toThrow(/the root of a bundle is an object/);
  });

  it("is written the same from Node Buffers", () => {
    const inBuffers = [root, hello, image].map(({ bytes }) => decodeBlob(Buffer.from(bytes)));
    const file = encodeBundle(rootLink, inBuffers);
    expect(hexOf(file)).toBe(`${rootHex}${helloHex}${imageHex}`);
  });
});
