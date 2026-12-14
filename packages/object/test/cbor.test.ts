import { hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { CborMap, cborItemIn, nestingLimit } from "../src/cbor.ts";

const itemOfHex = (hex: string) => cborItemIn(hexToBytes(hex));

describe("an item of CBOR", () => {
  it("is read of undefined, as an item that holds it", () => {
    expect(itemOfHex("f7")).toEqual({ value: undefined });
  });

  it("keeps both entries of a map under 1 and 1.0, in their order", () => {
    const value = itemOfHex("a201f5f93c00f4")?.value;
    expect(value).toBeInstanceOf(CborMap);
    expect((value as CborMap).entries).toEqual([
      [1, true],
      [1, false],
    ]);
  });

  it.each([
    ["no bytes", ""],
    ["a head cut short", "1901"],
    ["a half float cut short", "f900"],
    ["a string cut short", "6261"],
    ["an array cut short", "8201"],
    ["an array of indefinite length without its break", "9f01"],
    ["a map of indefinite length that ends after a key", "bf01ff"],
    ["a map of indefinite length that ends after a key, inside an array", "81bf010203ff"],
    ["a break outside an item of indefinite length", "ff"],
    ["a break in an array of definite length", "8201ff"],
    ["a chunk of a string that is not a string", "7f01ff"],
    ["a chunk of a string that is itself in chunks", "5f5f4101ffff"],
    ["an integer of indefinite length", "1f"],
    ["a tag of indefinite length", "df"],
    ["a head of reserved length", "1c"],
    ["a simple value under 32 in two bytes", "f810"],
    ["invalid UTF-8", "61ff"],
    ["a second item after the first", "0102"],
  ])("is not read of %s", (_, hex) => {
    expect(itemOfHex(hex)).toBeUndefined();
  });

  it.each([
    ["arrays", "81"],
    ["maps", "a100"],
    ["tags", "c1"],
    ["arrays of indefinite length", "9f"],
  ])("nests in as many %s as the limit, and no more", (_, head) => {
    const breaks = head === "9f" ? "ff" : "";
    expect(itemOfHex(`${head.repeat(nestingLimit)}00${breaks.repeat(nestingLimit)}`)).toBeDefined();
    expect(itemOfHex(`${head.repeat(nestingLimit + 1)}00${breaks.repeat(nestingLimit + 1)}`)).toBeUndefined();
  });

  it("nests no deeper for a string in chunks, which is a string", () => {
    expect(itemOfHex(`${"81".repeat(nestingLimit)}5f4101ff`)).toBeDefined();
    expect(itemOfHex(`${"81".repeat(nestingLimit)}7f6161ff`)).toBeDefined();
  });

  it("nests one deeper for the tag of a link, as for any tag", () => {
    const link = `da656f66215820${"00".repeat(32)}`;
    expect(itemOfHex(`${"81".repeat(nestingLimit - 1)}${link}`)).toBeDefined();
    expect(itemOfHex(`${"81".repeat(nestingLimit)}${link}`)).toBeUndefined();
  });
});
