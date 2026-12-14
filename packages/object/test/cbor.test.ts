import { hexToBytes } from "@noble/hashes/utils.js";
import { Tag } from "cbor2";
import { describe, expect, it } from "vitest";
import { byteStringIn, bytesReadFor, CborMap, cborSequenceIn, valueIn } from "../src/cbor.ts";

const sequenceOfHex = (hex: string) => cborSequenceIn(hexToBytes(hex))?.map(valueIn);

describe("a CBOR sequence", () => {
  it("is read of no bytes, as no items", () => {
    expect(sequenceOfHex("")).toEqual([]);
  });

  it("is read of items one after another, undefined among them", () => {
    expect(sequenceOfHex("01f7816161")).toEqual([1, undefined, ["a"]]);
  });

  it("keeps both entries of a map under 1 and 1.0, in their order", () => {
    const [map] = sequenceOfHex("a201f5f93c00f4") ?? [];
    expect(map).toBeInstanceOf(CborMap);
    expect((map as CborMap).entries).toEqual([
      [1, true],
      [1, false],
    ]);
  });

  it("keeps a tag as a tag, whatever its number", () => {
    const [tag] = sequenceOfHex("c100") ?? [];
    expect(tag).toBeInstanceOf(Tag);
    expect(tag).toMatchObject({ tag: 1, contents: 0 });
  });

  it.each([
    ["a break outside an item of indefinite length", "ff"],
    ["an array cut short", "8201"],
    ["a map of indefinite length that ends after a key", "bf01ff"],
    ["a head of reserved length", "1c"],
    ["invalid UTF-8", "61ff"],
    ["an item after one that is not read", "011c"],
  ])("is not read of %s", (_, hex) => {
    expect(sequenceOfHex(hex)).toBeUndefined();
  });
});

describe("the byte string of an item", () => {
  it("is the bytes of an item that is a byte string, in any head or in chunks", () => {
    const items = cborSequenceIn(hexToBytes("420102580201025f41014102ff")) ?? [];
    expect(items.map(byteStringIn)).toEqual([Uint8Array.of(1, 2), Uint8Array.of(1, 2), Uint8Array.of(1, 2)]);
  });

  it("is none for an item of another type", () => {
    const items = cborSequenceIn(hexToBytes("6161814101c14101")) ?? [];
    expect(items.map(byteStringIn)).toEqual([undefined, undefined, undefined]);
  });
});

describe("the bytes read for a tag", () => {
  it("are those of the tag in the sequence it is read from", () => {
    const [, tag] = sequenceOfHex("01c1820203f7") ?? [];
    expect(bytesReadFor(tag as Tag)).toEqual(hexToBytes("c1820203"));
  });

  it("are not given for a tag that is not read from bytes", () => {
    expect(() => bytesReadFor(new Tag(1, 0))).toThrow("not read from bytes");
  });
});
