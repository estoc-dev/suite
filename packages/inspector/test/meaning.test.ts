import type { Item } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { meaningOf } from "../src/index.ts";

const instant: Item = { type: "integer", format: "unix-milliseconds" };

describe("the meaning of a value", () => {
  it.each([
    [0, "1970-01-01T00:00:00.000Z"],
    [1763078400000, "2025-11-14T00:00:00.000Z"],
    [-1, "1969-12-31T23:59:59.999Z"],
  ])("is the instant %i milliseconds from the Unix epoch, in UTC, where the format says so", (at, text) => {
    expect(meaningOf(at, instant)).toBe(text);
  });

  it.each<[string, Parameters<typeof meaningOf>]>([
    ["an integer of no format", [7, { type: "integer" }]],
    ["a value of no field", [7, undefined]],
    ["a value that is not an integer, under the format of one", ["now", instant]],
    ["a value left out", [undefined, instant]],
    ["an instant beyond what a Date holds", [8.64e15 + 1, instant]],
  ])("is none for %s", (_, [value, type]) => {
    expect(meaningOf(value, type)).toBeUndefined();
  });
});
