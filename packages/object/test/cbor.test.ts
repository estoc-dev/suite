import { hexToBytes } from "@noble/hashes/utils.js";
import { Tag } from "cbor2";
import { assert, describe, expect, it } from "vitest";
import { bytesReadFor, CborMap, CborSequence } from "../src/cbor.ts";

const valuesOfHex = (hex: string) => new CborSequence(hexToBytes(hex)).items;

describe("a CBOR sequence", () => {
  it("is read of no bytes, as no items", () => {
    expect(valuesOfHex("")).toEqual([]);
  });

  it("is read of items one after another, undefined among them", () => {
    expect(valuesOfHex("01f7816161")).toEqual([1, undefined, ["a"]]);
  });

  it("keeps both entries of a map under 1 and 1.0, in their order", () => {
    const [map] = valuesOfHex("a201f5f93c00f4");
    assert.instanceOf(map, CborMap);
    expect(map.entries).toEqual([
      [1, true],
      [1, false],
    ]);
  });

  it("keeps a tag as a tag, whatever its number", () => {
    const [tag] = valuesOfHex("c100");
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
    expect(() => valuesOfHex(hex)).toThrow("the bytes are not a CBOR sequence");
  });
});

describe("the only item of a CBOR sequence", () => {
  it.each([
    ["an array", "8101", [1]],
    ["undefined", "f7", undefined],
  ])("is the item of a sequence of one, %s among them", (_, hex, item) => {
    expect(new CborSequence(hexToBytes(hex)).onlyItem).toEqual(item);
  });

  it.each([
    ["no items", "", 0],
    ["two items", "0101", 2],
  ])("is refused for %s", (_, hex, count) => {
    expect(() => new CborSequence(hexToBytes(hex)).onlyItem).toThrow(`the bytes hold ${count} CBOR items, not one`);
  });
});

describe("a byte string in a CBOR sequence", () => {
  it("is read as its bytes, in any head or in chunks", () => {
    expect(valuesOfHex("420102580201025f41014102ff")).toEqual([
      Uint8Array.of(1, 2),
      Uint8Array.of(1, 2),
      Uint8Array.of(1, 2),
    ]);
  });
});

describe("the bytes read for an item", () => {
  it.each([
    ["a tag", "c1820203"],
    ["an array", "820203"],
    ["a map", "a10203"],
  ])("are those of %s in the sequence it is read from", (_, hex) => {
    const [, item] = valuesOfHex(`01${hex}f7`);
    expect(bytesReadFor(item)).toEqual(hexToBytes(hex));
  });

  it("are not given for an item that is no tag, array or map", () => {
    const [item] = valuesOfHex("4101");
    expect(() => bytesReadFor(item)).toThrow("not a tag, an array or a map");
  });

  it("are not given for a tag that is not read from bytes", () => {
    expect(() => bytesReadFor(new Tag(1, 0))).toThrow("not a tag, an array or a map read from bytes");
  });
});
