import { encodeValue, LinkValue, linkOf, setOf, type Value } from "@estoc/object";
import { any, array, boolean, bytes, integer, link, optional, schema, set, string } from "@estoc/schema";
import { nodeDatabase } from "@estoc/store/node";
import { runOn, type SqliteDatabase, sql } from "@estoc/store/sqlite";
import { wasmMemoryDatabase } from "@estoc/store/wasm";
import { describe, expect, it } from "vitest";
import { fieldValueOf, valueKeptAs } from "../src/index.ts";

const there = new LinkValue(linkOf(new TextEncoder().encode("there")));
const elsewhere = new LinkValue(linkOf(new TextEncoder().encode("elsewhere")));

const card = schema("Card", {
  at: integer(),
  to: optional(link()),
  isOpen: boolean(),
  name: string(),
  seal: bytes(),
  tags: set(string()),
  lines: array(integer()),
  copies: array(link()),
  seals: array(bytes()),
  answers: array(boolean()),
  extra: any(),
});

describe("what is kept for a value under a field", () => {
  it("is a number, a string or bytes as it is, a link as its string and a boolean as 1 or 0", () => {
    expect(fieldValueOf(card, "at", -5)).toBe(-5);
    expect(fieldValueOf(card, "name", "Zoë")).toBe("Zoë");
    expect(fieldValueOf(card, "to", there)).toBe(there.link);
    expect(fieldValueOf(card, "isOpen", true)).toBe(1);
    expect(fieldValueOf(card, "isOpen", false)).toBe(0);
    expect(fieldValueOf(card, "seal", Uint8Array.of(0, 255))).toEqual(Uint8Array.of(0, 255));
  });

  it("is the JSON of an array or a set, with a link as its string and bytes as their hex", () => {
    expect(fieldValueOf(card, "tags", setOf(["b", "a"]))).toBe('["a","b"]');
    expect(fieldValueOf(card, "lines", [3, -1])).toBe("[3,-1]");
    expect(fieldValueOf(card, "lines", [])).toBe("[]");
    expect(fieldValueOf(card, "copies", [there, elsewhere])).toBe(JSON.stringify([there.link, elsewhere.link]));
    expect(fieldValueOf(card, "seals", [Uint8Array.of(0, 255), Uint8Array.of()])).toBe('["00ff",""]');
    expect(fieldValueOf(card, "answers", [true, false])).toBe("[true,false]");
  });

  it("is a number or a string as it is under a field that takes any value, and else the bytes it is written to", () => {
    expect(fieldValueOf(card, "extra", 7)).toBe(7);
    expect(fieldValueOf(card, "extra", there.link)).toBe(there.link);
    for (const value of [true, there, Uint8Array.of(0, 255), [3, 1], { nested: [there] }])
      expect(fieldValueOf(card, "extra", value)).toEqual(encodeValue(value));
  });

  it("is read back as the value, a string under a field that holds any value as a string though it reads as a link", () => {
    const held: readonly (readonly [string, Value])[] = [
      ["at", Number.MIN_SAFE_INTEGER],
      ["name", "a\u0000b"],
      ["name", there.link],
      ["to", there],
      ["isOpen", false],
      ["isOpen", true],
      ["seal", Uint8Array.of(0, 255)],
      ["seal", Uint8Array.of()],
      ["tags", setOf(["b", "a\u0000", 'quoted "so"'])],
      ["lines", [3, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]],
      ["lines", []],
      ["copies", [there, elsewhere, there]],
      ["seals", [Uint8Array.of(0, 255), Uint8Array.of()]],
      ["answers", [true, false]],
      ["extra", there],
      ["extra", there.link],
      ["extra", 7],
      ["extra", true],
      ["extra", { nested: [there, "text"] }],
    ];
    for (const [field, value] of held)
      expect(valueKeptAs(card, field, fieldValueOf(card, field, value))).toEqual(value);
  });
});

describe.each<readonly [string, () => SqliteDatabase | Promise<SqliteDatabase>]>([
  ["the SQLite of Node", () => nodeDatabase()],
  ["the SQLite that is WebAssembly", wasmMemoryDatabase],
])("a statement run by %s", (_, database) => {
  async function itemsOf(field: string, value: Value, item = sql`item.value`) {
    const connection = (await database()).open();
    try {
      const kept = fieldValueOf(card, field, value);
      return runOn(connection, sql`SELECT item.key AS position, ${item} AS item FROM json_each(${kept}) item`);
    } finally {
      connection.close();
    }
  }

  it("reads each item of an array at its position, as what is kept for one under a field of its own", async () => {
    expect(await itemsOf("copies", [there, elsewhere])).toEqual([
      { position: 0, item: fieldValueOf(card, "to", there) },
      { position: 1, item: fieldValueOf(card, "to", elsewhere) },
    ]);
    expect(await itemsOf("lines", [3, -1])).toEqual([
      { position: 0, item: 3 },
      { position: 1, item: -1 },
    ]);
    expect(await itemsOf("tags", setOf(["b", "a"]))).toEqual([
      { position: 0, item: "a" },
      { position: 1, item: "b" },
    ]);
    expect(await itemsOf("answers", [true, false])).toEqual([
      { position: 0, item: fieldValueOf(card, "isOpen", true) },
      { position: 1, item: fieldValueOf(card, "isOpen", false) },
    ]);
  });

  it("reads each item of an array of bytes as the bytes, once it takes them of their hex", async () => {
    expect(await itemsOf("seals", [Uint8Array.of(0, 255), Uint8Array.of()], sql`unhex(item.value)`)).toEqual([
      { position: 0, item: fieldValueOf(card, "seal", Uint8Array.of(0, 255)) },
      { position: 1, item: fieldValueOf(card, "seal", Uint8Array.of()) },
    ]);
  });

  it("reads no item of an array that holds none", async () => {
    expect(await itemsOf("lines", [])).toEqual([]);
  });
});
