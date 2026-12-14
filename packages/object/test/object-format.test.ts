import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { nestingLimit } from "../src/cbor.ts";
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
import { fieldsIn } from "../src/object-format.ts";

const descriptor = new Bytes(new TextEncoder().encode("descriptor")).link;
const a = new Bytes(new TextEncoder().encode("a")).link;
const b = new Bytes(new TextEncoder().encode("b")).link;

// why: the bytes of the tests are written out by hand, in hex, so that they do not turn on the
// encoder they test.
const objectHead = "da656f663f82";
const linkHex = (link: Link<unknown>) => `da656f66215820${link.slice("sha256:".length)}`;
const objectHex = (fields: string, descriptorHex = linkHex(descriptor)) => `${objectHead}${descriptorHex}${fields}`;
const objectHexHolding = (value: string) => objectHex(`a16176${value}`);
// why: the tag of the object, its array and the tag of a link each nest a link in the data one deeper.
const depthAroundData = 3;

const decoded = (bytes: Uint8Array) => {
  const object = objectFormat.decode(bytes);
  if (object === undefined) throw new Error("the bytes are not an object");
  return object;
};
const decodeHex = (hex: string) => decoded(hexToBytes(hex));
const fieldsOfHex = (hex: string) => fieldsIn(decodeHex(hex));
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
    expect(fieldsOfHex(objectHexHolding(hex))).toEqual({ v: value });
  });

  it("keeps a member named __proto__ as a member", () => {
    const source = JSON.parse('{"__proto__":{"__proto__":1}}');
    const fields = fieldsIn(decoded(encoded(source)));
    expect(Object.hasOwn(fields, "__proto__")).toBe(true);
    expect(Object.entries(fields)).toEqual([["__proto__", JSON.parse('{"__proto__":1}')]]);
  });
});

describe("the fields of an object", () => {
  it.each(valuesRefused)("are refused where the data holds %s", (_, hex) => {
    expect(() => fieldsOfHex(objectHexHolding(hex))).toThrow();
  });

  it("are refused where the tag of the format is in a longer head", () => {
    const hex = `db00000000656f663f82${linkHex(descriptor)}a0`;
    expect(decodeHex(hex).links).toEqual([descriptor]);
    expect(() => fieldsOfHex(hex)).toThrow();
  });

  it.each([
    ["keys out of order", "a2616201616101"],
    ["a longer key before a shorter one", "a262616101616201"],
    ["a repeated key", "a2616101616101"],
    ["a key that is not a string", "a10101"],
    ["an array", "80"],
    ["a string", "6568656c6c6f"],
    ["null", "f6"],
  ])("are refused where the data is %s", (_, hex) => {
    expect(() => decodeHex(objectHex(hex))).not.toThrow();
    expect(() => fieldsOfHex(objectHex(hex))).toThrow();
  });

  it("are read from the same bytes written the one way", () => {
    expect(fieldsOfHex(objectHexHolding("01"))).toEqual({ v: 1 });
    expect(fieldsOfHex(objectHex("a2616101616201"))).toEqual({ a: 1, b: 1 });
    expect(fieldsOfHex(objectHex("a0"))).toEqual({});
  });

  it("are the same map each time a decoded object is read for them", () => {
    const object = decodeHex(objectHex("a0"));
    expect(fieldsIn(object)).toBe(fieldsIn(object));
  });
});

describe("decoding", () => {
  it.each([
    ["a byte after the object", `${objectHex("a0")}00`],
    ["a second object after the first", objectHex("a0").repeat(2)],
    ["no bytes", ""],
    ["a map under no tag", "a0"],
    ["a descriptor and data under no tag", `82${linkHex(descriptor)}a0`],
    ["a link under no tag of the format", linkHex(descriptor)],
    ["a descriptor without data", `da656f663f81${linkHex(descriptor)}`],
    ["a third item after its data", `da656f663f83${linkHex(descriptor)}a0a0`],
    ["a descriptor named by a string", objectHex("a0", "6473656c66")],
    ["a descriptor named by a hash that is bytes", objectHex("a0", `5820${a.slice("sha256:".length)}`)],
    ["a link of 31 bytes in the data", objectHex(`da656f6621581f${"00".repeat(31)}`)],
    ["a link around a string in the data", objectHex("da656f66216161")],
    ["a link in chunks of 31 bytes in all", objectHex(`da656f66215f5810${"00".repeat(16)}4f${"00".repeat(15)}ff`)],
    ["invalid UTF-8 in a key of the data", objectHex("a161ff01")],
    ["a chunk of a string that is not a string", objectHex("7f01ff")],
    ["a string of indefinite length without its break", objectHex("7f6161")],
    ["a break outside an item of indefinite length", objectHex("ff")],
    ["a simple value under 32 in two bytes", objectHex("f810")],
    ["data in more arrays than the limit", objectHex(`${"81".repeat(nestingLimit + 1)}00`)],
    ["data in more tags than the limit", objectHex(`${"c1".repeat(nestingLimit + 1)}00`)],
    ["a half float cut short at the end", objectHex("f900")],
    ["an array cut short in its last item", objectHex("82011901")],
    ["a map of indefinite length that ends after a key", objectHex(`bf${linkHex(a)}ff`)],
    ["a map of indefinite length that ends after a key, inside an array", objectHex(`81bf0102${linkHex(a)}ff`)],
    ["an object of indefinite length without its break", `da656f663f9f${linkHex(descriptor)}a0`],
  ])("refuses %s", (_, hex) => {
    expect(() => decodeHex(hex)).toThrow();
  });

  it.each([
    ["null", "f6"],
    ["undefined", "f7"],
    ["a float", "f93e00"],
    ["an integer written as a float", "f93c00"],
    ["the same float in a wider head", "fa3f800000"],
    ["an integer in a longer head", "1801"],
    ["an integer equal to 2^53", "1b0020000000000000"],
    ["a bignum", "c249010000000000000000"],
    ["a tag other than that of a link", "c100"],
    ["a string", "6568656c6c6f"],
    ["an array holding a map", "81a16178f5"],
    ["a map with integer keys", "a21864012002"],
    ["a map with its keys out of order", "a22002186401"],
    ["an array of indefinite length", "9f01ff"],
  ])("reads data that is %s, and the descriptor alone as its links", (_, hex) => {
    expect(decodeHex(objectHex(hex)).links).toEqual([descriptor]);
  });

  it("reads an object whose array is of indefinite length, though not as fields", () => {
    const hex = `da656f663f9f${linkHex(descriptor)}${linkHex(a)}ff`;
    expect(decodeHex(hex).links).toEqual([descriptor, a]);
    expect(() => fieldsOfHex(`da656f663f9f${linkHex(descriptor)}a0ff`)).toThrow();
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
    expect(fieldsIn(decoded(bytes))).toEqual({ v: new Uint8Array(length) });
  });

  it("refuses a field that nests deeper than an object is read, one inside the map of fields, and writes one as deep as that", () => {
    const nested = (levels: number): Value => (levels === 0 ? new LinkValue(a) : [nested(levels - 1)]);
    const levelsInsideFields = nestingLimit - depthAroundData - 1;
    expect(decoded(encoded({ v: nested(levelsInsideFields) })).links).toEqual([descriptor, a]);
    expect(() => encoded({ v: nested(levelsInsideFields + 1) })).toThrow(`nests at most ${nestingLimit} deep`);
  });

  it("refuses a link that is not one", () => {
    expect(() => new LinkValue("sha256:ABC" as Link<never>)).toThrow();
    expect(() => objectFormat.encode(new ObjectValue("note" as Link<never>, {}))).toThrow();
  });
});

describe("the links in an object", () => {
  it("are the ones under the tag of a link, at every depth an object is read at, its descriptor first", () => {
    const value = new ObjectValue(descriptor, {
      list: [new LinkValue(a), { nested: [new LinkValue(b)] }],
      again: new LinkValue(b),
    });
    expect(decoded(objectFormat.encode(value)).links).toEqual([descriptor, a, b, b]);
  });

  it("leave out a hash that is bytes, and a string that reads as a link, as a member or as a key", () => {
    const value = new ObjectValue(descriptor, {
      hash: hexToBytes(a.slice("sha256:".length)),
      text: a,
      map: { [a]: 1 },
    });
    expect(decoded(objectFormat.encode(value)).links).toEqual([descriptor]);
  });

  it.each([
    ["the data itself", linkHex(a)],
    ["a key of a map", `a1${linkHex(a)}f6`],
    ["an array inside a tag other than that of a link", `d9d9f781${linkHex(a)}`],
  ])("take in a link that is %s", (_, hex) => {
    expect(decodeHex(objectHex(hex)).links).toEqual([descriptor, a]);
  });

  it("take in the descriptor and data of an object held in the data, as links of the one that holds it", () => {
    expect(decodeHex(objectHex(objectHex(linkHex(a)))).links).toEqual([descriptor, descriptor, a]);
  });

  it.each([
    ["a string of indefinite length", "7f6161ff"],
    ["bytes of indefinite length", "5f4101ff"],
    ["a simple value", "f0"],
    ["a simple value in two bytes", "f8ff"],
    ["undefined", "f7"],
  ])("take in a link after %s, which the fields of the object do not hold", (_, hex) => {
    const objectHexWith = objectHex(`82${hex}${linkHex(a)}`);
    expect(decodeHex(objectHexWith).links).toEqual([descriptor, a]);
    expect(() => fieldsOfHex(objectHex(`a16176${hex}`))).toThrow();
  });

  it.each([
    ["1 and 1.0", `a201${linkHex(a)}f93c00${linkHex(b)}`],
    ["the same key twice", `a201${linkHex(a)}01${linkHex(b)}`],
  ])("take in the links under two keys of a map that are %s, in their order", (_, hex) => {
    expect(decodeHex(objectHex(hex)).links).toEqual([descriptor, a, b]);
    expect(() => fieldsOfHex(objectHex(hex))).toThrow();
  });

  it("take in a link whose bytes are in chunks", () => {
    const digest = a.slice("sha256:".length);
    const hex = `da656f66215f50${digest.slice(0, 32)}50${digest.slice(32)}ff`;
    expect(decodeHex(objectHex(hex)).links).toEqual([descriptor, a]);
  });

  it.each([
    ["arrays", "81"],
    ["maps", "a100"],
    ["tags", "c1"],
  ])("take in a link in data in so many %s that the object nests as deep as the limit, and no deeper", (_, head) => {
    const levels = nestingLimit - depthAroundData;
    expect(decodeHex(objectHex(`${head.repeat(levels)}${linkHex(a)}`)).links).toEqual([descriptor, a]);
    expect(() => decodeHex(objectHex(`${head.repeat(levels + 1)}${linkHex(a)}`))).toThrow();
  });

  it("take in a link next to a string in chunks, which nests no deeper than a string", () => {
    const levels = nestingLimit - depthAroundData - 1;
    const hex = objectHex(`${"81".repeat(levels)}82${"5f4101ff"}${linkHex(a)}`);
    expect(decodeHex(hex).links).toEqual([descriptor, a]);
  });

  it("leave out the CBOR held in bytes", () => {
    expect(decodeHex(objectHex(`d8185827${linkHex(a)}`)).links).toEqual([descriptor]);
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
