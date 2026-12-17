import { hexToBytes } from "@noble/hashes/utils.js";
import { Tag } from "cbor2";
import { describe, expect, it } from "vitest";
import { bytesReadFor, CborMap, CborSequence, valueOfItem } from "../src/cbor.ts";

const itemsOfHex = (hex: string) => new CborSequence(hexToBytes(hex)).items;
const valuesOfHex = (hex: string) => itemsOfHex(hex).map(valueOfItem);

describe("a CBOR sequence", () => {
  it("is read of no bytes, as no items", () => {
    expect(valuesOfHex("")).toEqual([]);
  });

  it("is read of items one after another, undefined among them", () => {
    expect(valuesOfHex("01f7816161")).toEqual([1, undefined, ["a"]]);
  });

  it("keeps both entries of a map under 1 and 1.0, in their order", () => {
    const [map] = valuesOfHex("a201f5f93c00f4");
    expect(map).toBeInstanceOf(CborMap);
    expect((map as CborMap).entries).toEqual([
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
  it("is the item of a sequence of one", () => {
    expect(valueOfItem(new CborSequence(hexToBytes("8101")).onlyItem)).toEqual([1]);
  });

  it.each([
    ["no items", "", 0],
    ["two items", "0101", 2],
  ])("is refused for %s", (_, hex, count) => {
    expect(() => new CborSequence(hexToBytes(hex)).onlyItem).toThrow(`the bytes hold ${count} CBOR items, not one`);
  });
});

describe("the byte string of an item", () => {
  it("is the bytes of an item that is a byte string, in any head or in chunks", () => {
    const items = itemsOfHex("420102580201025f41014102ff");
    expect(items.map((item) => item.byteString)).toEqual([
      Uint8Array.of(1, 2),
      Uint8Array.of(1, 2),
      Uint8Array.of(1, 2),
    ]);
  });

  it("is none for an item of another type", () => {
    const items = itemsOfHex("6161814101c14101");
    expect(items.map((item) => item.byteString)).toEqual([undefined, undefined, undefined]);
  });
});

describe("the bytes read for a tag", () => {
  it("are those of the tag in the sequence it is read from", () => {
    const [, tag] = valuesOfHex("01c1820203f7");
    expect(bytesReadFor(tag as Tag)).toEqual(hexToBytes("c1820203"));
  });

  it("are not given for a tag that is not read from bytes", () => {
    expect(() => bytesReadFor(new Tag(1, 0))).toThrow("not read from bytes");
  });
});
