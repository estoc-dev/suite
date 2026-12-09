import { encodeValue, LinkValue, linkOf, setOf, type Value } from "@estoc/object";
import { any, array, boolean, bytes, integer, link, optional, schema, set, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { fieldValueOf, valueKeptAs } from "../src/index.ts";

const there = new LinkValue(linkOf(new TextEncoder().encode("there")));

const card = schema("Card", {
  at: integer(),
  to: optional(link()),
  isOpen: boolean(),
  name: string(),
  seal: bytes(),
  tags: set(string()),
  lines: array(integer()),
  extra: any(),
});

describe("what is kept for a value under a field", () => {
  it("is a number or a string as it is, a link as its string under a field that holds links, and else the bytes it is written to", () => {
    expect(fieldValueOf(card, "at", -5)).toBe(-5);
    expect(fieldValueOf(card, "name", "Zoë")).toBe("Zoë");
    expect(fieldValueOf(card, "to", there)).toBe(there.link);
    for (const [field, value] of [
      ["isOpen", true],
      ["seal", Uint8Array.of(0, 255)],
      ["tags", setOf(["b", "a"])],
      ["lines", [3, 1]],
      ["extra", there],
      ["extra", { nested: [there] }],
    ] as const)
      expect(fieldValueOf(card, field, value)).toEqual(encodeValue(value));
  });

  it("is read back as the value, a string under a field that holds any value as a string though it reads as a link", () => {
    const held: readonly (readonly [string, Value])[] = [
      ["at", Number.MIN_SAFE_INTEGER],
      ["name", "a\u0000b"],
      ["name", there.link],
      ["to", there],
      ["isOpen", false],
      ["seal", Uint8Array.of(0, 255)],
      ["tags", setOf(["b", "a"])],
      ["lines", [3, 1]],
      ["extra", there],
      ["extra", there.link],
      ["extra", 7],
      ["extra", { nested: [there, "text"] }],
    ];
    for (const [field, value] of held)
      expect(valueKeptAs(card, field, fieldValueOf(card, field, value))).toEqual(value);
  });
});
