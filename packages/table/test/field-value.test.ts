import { BareLink, PlainBlob, setOf, type Value } from "@estoc/object";
import { array, boolean, bytes, integer, link, optional, schema, set, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { fieldValueOf, valueKeptAs } from "../src/field-value.ts";

const there = new BareLink(new PlainBlob(new TextEncoder().encode("there")).link);
const elsewhere = new BareLink(new PlainBlob(new TextEncoder().encode("elsewhere")).link);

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
});

describe("what is kept for a value under a field", () => {
  it("is read back as the value, a string as a string though it reads as a link", () => {
    const heldValues: readonly (readonly [keyof typeof card.fields, Value])[] = [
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
    ];
    for (const [name, value] of heldValues)
      expect(valueKeptAs(card.fields[name], fieldValueOf(card, name, value))).toEqual(value);
  });
});
