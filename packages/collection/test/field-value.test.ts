import { encodeValue, LinkValue, linkOf, setOf, type Value } from "@estoc/object";
import { any, array, boolean, bytes, integer, link, optional, schema, set, string } from "@estoc/schema";
import { runOn, sql } from "@estoc/store/sqlite";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { fieldValueOf } from "../src/field-value.ts";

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
});

describe("a statement", () => {
  function itemsOf(field: string, value: Value, item = sql`item.value`) {
    const connection = memoryDatabase().open();
    try {
      const kept = fieldValueOf(card, field, value);
      return runOn(connection, sql`SELECT item.key AS position, ${item} AS item FROM json_each(${kept}) item`);
    } finally {
      connection.close();
    }
  }

  it("reads each item of an array at its position, as what is kept for one under a field of its own", () => {
    expect(itemsOf("copies", [there, elsewhere])).toEqual([
      { position: 0, item: fieldValueOf(card, "to", there) },
      { position: 1, item: fieldValueOf(card, "to", elsewhere) },
    ]);
    expect(itemsOf("lines", [3, -1])).toEqual([
      { position: 0, item: 3 },
      { position: 1, item: -1 },
    ]);
    expect(itemsOf("tags", setOf(["b", "a"]))).toEqual([
      { position: 0, item: "a" },
      { position: 1, item: "b" },
    ]);
    expect(itemsOf("answers", [true, false])).toEqual([
      { position: 0, item: fieldValueOf(card, "isOpen", true) },
      { position: 1, item: fieldValueOf(card, "isOpen", false) },
    ]);
  });

  it("reads each item of an array of bytes as the bytes, once it takes them of their hex", () => {
    expect(itemsOf("seals", [Uint8Array.of(0, 255), Uint8Array.of()], sql`unhex(item.value)`)).toEqual([
      { position: 0, item: fieldValueOf(card, "seal", Uint8Array.of(0, 255)) },
      { position: 1, item: fieldValueOf(card, "seal", Uint8Array.of()) },
    ]);
  });

  it("reads no item of an array that holds none", () => {
    expect(itemsOf("lines", [])).toEqual([]);
  });
});
