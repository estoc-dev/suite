import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import {
  Bytes,
  isLink,
  type Link,
  LinkValue,
  linksIn,
  memberOf,
  ObjectValue,
  objectFormat,
  type Value,
  type ValueMap,
} from "../src/index.ts";

const descriptor = new Bytes(new TextEncoder().encode("descriptor")).link;
const a = new Bytes(new TextEncoder().encode("a")).link;
const b = new Bytes(new TextEncoder().encode("b")).link;

// why: the bytes of the tests are written out by hand, in hex, so that they do not turn on the
// encoder they test.
const objectHead = "da656f663f82";
const linkHex = (link: Link<unknown>) => `da656f66215820${link.slice("sha256:".length)}`;
const objectHex = (fields: string, descriptorHex = linkHex(descriptor)) => `${objectHead}${descriptorHex}${fields}`;
const objectHexHolding = (value: string) => objectHex(`a16176${value}`);
const decodeHex = (hex: string) => objectFormat.decode(hexToBytes(hex));
const encoded = (data: ValueMap) => objectFormat.encode(new ObjectValue(descriptor, data));

const valuesWritten: [string, Value, string][] = [
  ["zero", 0, "00"],
  ["23", 23, "17"],
  ["24", 24, "1818"],
  ["255", 255, "18ff"],
  ["256", 256, "190100"],
  ["65535", 65535, "19ffff"],
  ["65536", 65536, "1a00010000"],
  ["2^32", 2 ** 32, "1b0000000100000000"],
  ["2^53 - 1", 2 ** 53 - 1, "1b001fffffffffffff"],
  ["-1", -1, "20"],
  ["-24", -24, "37"],
  ["-25", -25, "3818"],
  ["-(2^53 - 1)", -(2 ** 53 - 1), "3b001ffffffffffffe"],
  ["bytes", Uint8Array.of(1, 2), "420102"],
  ["no bytes", new Uint8Array(), "40"],
  ["a string", "hello", "6568656c6c6f"],
  ["a string beyond ASCII", "簽", "63e7b0bd"],
  ["an empty string", "", "60"],
  ["true", true, "f5"],
  ["false", false, "f4"],
  ["an array", [1, "a", [true]], "8301616181f5"],
  ["a map, its keys in the order of their bytes", { b: 1, aa: 3, a: 2 }, "a361610261620162616103"],
  ["a link", new LinkValue(a), linkHex(a)],
  ["a hash that is bytes", hexToBytes(a.slice("sha256:".length)), `5820${a.slice("sha256:".length)}`],
];

const valuesRefused: [string, string][] = [
  ["an integer in a longer head", "1801"],
  ["a length in a longer head", "780161"],
  ["the tag of a link in a longer head", `db00000000656f66215820${a.slice("sha256:".length)}`],
  ["a map with its keys out of order", "a2616201616101"],
  ["a map with a longer key before a shorter one", "a262616101616201"],
  ["a map with a repeated key", "a2616101616101"],
  ["a map with a key that is not a string", "a10101"],
  ["an array of indefinite length", "9f01ff"],
  ["a map of indefinite length", "bf616101ff"],
  ["a string of indefinite length", "7f6161ff"],
  ["bytes of indefinite length", "5f4101ff"],
  ["a float", "f93e00"],
  ["an integer written as a float", "f93c00"],
  ["negative zero", "f98000"],
  ["NaN", "f97e00"],
  ["Infinity", "f97c00"],
  ["null", "f6"],
  ["undefined", "f7"],
  ["a simple value", "f0"],
  ["2^53", "1b0020000000000000"],
  ["-(2^53)", "3b001fffffffffffff"],
  ["a bignum", "c249010000000000000000"],
  ["a tag other than that of a link", "d82a4100"],
  ["a hash under the tag IANA registers for SHA-256", `d9486c5820${a.slice("sha256:".length)}`],
  ["a link of 31 bytes", `da656f6621581f${"00".repeat(31)}`],
  ["a link of 33 bytes", `da656f66215821${"00".repeat(33)}`],
  ["a link around a string", "da656f66216161"],
  ["an object", objectHex("a0")],
  ["invalid UTF-8 in a string", "61ff"],
  ["a surrogate written in UTF-8", "63eda080"],
];

describe("an object", () => {
  it("is the tag of the format, around its descriptor and the map of its fields", () => {
    const bytes = encoded({ text: "hello" });
    expect(bytesToHex(bytes)).toBe(
      `da656f663f82da656f66215820${descriptor.slice("sha256:".length)}a164746578746568656c6c6f`,
    );
    expect(bytes).toHaveLength(57);
  });

  it.each(valuesWritten)("writes %s one way, and reads it back", (_, value, hex) => {
    expect(bytesToHex(encoded({ v: value }))).toBe(objectHexHolding(hex));
    expect(decodeHex(objectHexHolding(hex))).toEqual(new ObjectValue(descriptor, { v: value }));
  });

  it("keeps a member named __proto__ as a member", () => {
    const source = JSON.parse('{"__proto__":{"__proto__":1}}');
    const { data } = objectFormat.decode(encoded(source));
    expect(Object.hasOwn(data, "__proto__")).toBe(true);
    expect(Object.entries(data)).toEqual([["__proto__", JSON.parse('{"__proto__":1}')]]);
  });
});

describe("strict decoding", () => {
  it.each(valuesRefused)("refuses %s in the data of an object", (_, hex) => {
    expect(() => objectFormat.decode(hexToBytes(objectHexHolding(hex)))).toThrow();
  });

  it.each([
    ["the tag of the format in a longer head", `db00000000656f663f82${linkHex(descriptor)}a0`],
    ["keys out of order", objectHex("a2616201616101")],
    ["a longer key before a shorter one", objectHex("a262616101616201")],
    ["a repeated key", objectHex("a2616101616101")],
    ["a key that is not a string", objectHex("a10101")],
    ["invalid UTF-8 in a key", objectHex("a161ff01")],
    ["a byte after the object", `${objectHex("a0")}00`],
    ["a second object after the first", objectHex("a0").repeat(2)],
    ["no bytes", ""],
    ["a map under no tag", "a0"],
    ["a descriptor and data under no tag", `82${linkHex(descriptor)}a0`],
    ["a link under no tag of the format", linkHex(descriptor)],
    ["a descriptor without data", `da656f663f81${linkHex(descriptor)}`],
    ["a third item after its data", `da656f663f83${linkHex(descriptor)}a0a0`],
    ["data that is not a map", `${objectHead}${linkHex(descriptor)}80`],
    ["a descriptor named by a string", objectHex("a0", "6473656c66")],
    ["a descriptor named by a hash that is bytes", objectHex("a0", `5820${a.slice("sha256:".length)}`)],
  ])("refuses %s", (_, hex) => {
    expect(() => objectFormat.decode(hexToBytes(hex))).toThrow();
  });

  it("reads the same bytes written the one way", () => {
    expect(decodeHex(objectHexHolding("01")).data).toEqual({ v: 1 });
    expect(decodeHex(objectHex("a2616101616201")).data).toEqual({ a: 1, b: 1 });
    expect(decodeHex(objectHex("a0")).data).toEqual({});
  });
});

describe("encoding", () => {
  it.each<[string, unknown]>([
    ["a fraction", 1.5],
    ["NaN", Number.NaN],
    ["2^53", 2 ** 53],
    ["-(2^53)", -(2 ** 53)],
    ["1e21", 1e21],
    ["a bigint", 10n],
    ["null", null],
    ["undefined", undefined],
    ["a lone surrogate", "\ud800"],
    ["a key with a lone surrogate", { "\ud800": 1 }],
    ["a hole in an array", new Array(2)],
    ["a Date", new Date(0)],
    ["a Map", new Map([["a", 1]])],
    ["an object inside data", new ObjectValue(descriptor, {})],
  ])("refuses %s", (_, value) => {
    expect(() => encoded({ v: value as Value })).toThrow();
    expect(() => encoded({ v: [{ nested: value as Value }] })).toThrow();
  });

  it.each([1, 64, 100, 5000])("gives plain bytes, not a Node Buffer, around %i bytes", (length) => {
    const bytes = encoded({ v: new Uint8Array(length) });
    expect(Buffer.isBuffer(bytes)).toBe(false);
    expect(objectFormat.decode(bytes)).toEqual(new ObjectValue(descriptor, { v: new Uint8Array(length) }));
  });

  it("refuses a link that is not one", () => {
    expect(() => new LinkValue("sha256:ABC" as Link<never>)).toThrow();
    expect(() => objectFormat.encode(new ObjectValue("note" as Link<never>, {}))).toThrow();
  });
});

describe("the links in an object", () => {
  it("are the ones under the tag of a link, at any depth, its descriptor among them", () => {
    const value = new ObjectValue(descriptor, {
      list: [new LinkValue(a), { nested: [new LinkValue(b)] }],
      again: new LinkValue(b),
    });
    expect([...objectFormat.links(value)]).toEqual([descriptor, a, b, b]);
  });

  it("leave out a hash that is bytes, and a string that reads as a link, as a member or as a key", () => {
    const value = new ObjectValue(descriptor, {
      hash: hexToBytes(a.slice("sha256:".length)),
      text: a,
      map: { [a]: 1 },
    });
    expect([...objectFormat.links(value)]).toEqual([descriptor]);
  });
});

describe("the links in the data of an object", () => {
  it("are those in the object less its descriptor", () => {
    expect([...linksIn({ list: [new LinkValue(a), { nested: [new LinkValue(b)] }] })]).toEqual([a, b]);
  });
});

describe("the member of a map", () => {
  it.each(["absent", "constructor", "__proto__"])(
    "is none under %s, where the map holds nothing of its own",
    (name) => {
      expect(memberOf({ held: 1 }, name)).toBeUndefined();
    },
  );

  it.each(["held", "constructor", "__proto__"])("is what the map holds under %s", (name) => {
    expect(memberOf(Object.fromEntries([[name, 1]]), name)).toBe(1);
  });
});

describe("a link", () => {
  it("is sha256: and 64 lowercase hex digits", () => {
    expect(isLink(a)).toBe(true);
  });

  it.each([a.toUpperCase(), a.slice(0, -1), `${a}0`, ` ${a}`, a.replace("sha256:", "sha512:"), 7])(
    "is not %j",
    (value) => {
      expect(isLink(value)).toBe(false);
    },
  );
});
