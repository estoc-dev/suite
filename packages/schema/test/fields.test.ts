import { type EncodedObject, type LinkValue, type SetValue, setOf, type Value } from "@estoc/object";
import { describe, expectTypeOf, it } from "vitest";
import { any, array, boolean, bytes, type DataOf, integer, link, optional, schema, set, string } from "../src/index.ts";

const note = schema("Note", {
  text: string(),
  at: integer(),
  key: bytes(),
  counts: array(integer()),
  isDraft: optional(boolean()),
  tags: set(string()),
  more: optional(any()),
});

interface Identity extends EncodedObject<DataOf<typeof identity>> {}
interface SignedIdentity extends EncodedObject<DataOf<typeof signedIdentity>> {}
const identity = schema("Identity", { at: integer(), prior: optional(link<SignedIdentity>()) });
const signedIdentity = schema("Signed Identity", { identity: link<Identity>(), signature: bytes() });

describe("DataOf", () => {
  it("reads each field as its type, and an optional one as a member that may be left out", () => {
    expectTypeOf<DataOf<typeof note>>().toEqualTypeOf<{
      readonly text: string;
      readonly at: number;
      readonly key: Uint8Array;
      readonly counts: readonly number[];
      readonly isDraft?: boolean;
      readonly tags: SetValue<string>;
      readonly more?: Value;
    }>();
  });

  it("names a field that is written as a number by its digits, as the object does", () => {
    const positions = schema("Positions", { at: integer(), 0: integer(), 1: optional(integer()) });
    expectTypeOf<keyof DataOf<typeof positions>>().toEqualTypeOf<"at" | "0" | "1">();
    expectTypeOf<DataOf<typeof positions>>().toEqualTypeOf<{
      readonly at: number;
      readonly "0": number;
      readonly "1"?: number;
    }>();
  });

  it("reads a link as one to what the schema's program says it names, though two schemas link to each other", () => {
    expectTypeOf<DataOf<typeof identity>>().toEqualTypeOf<{
      readonly at: number;
      readonly prior?: LinkValue<SignedIdentity>;
    }>();
    expectTypeOf<DataOf<typeof signedIdentity>["identity"]>().toEqualTypeOf<LinkValue<Identity>>();
  });
});

describe("optional", () => {
  it("marks a field once, and not the items of an array or a set", () => {
    // @ts-expect-error: the items of an array are not optional.
    array(optional(string()));
    // @ts-expect-error: the items of a set are not optional.
    set(optional(string()));
    // @ts-expect-error: a field is optional once.
    optional(optional(string()));
  });

  it("marks no array or set, which holds nothing where another field is left out", () => {
    // @ts-expect-error: an array is not optional.
    optional(array(string()));
    // @ts-expect-error: a set is not optional.
    optional(set(string()));
  });
});

describe.each([
  ["array", array],
  ["set", set],
] as const)("%s", (_, holding) => {
  it("holds items of one type that is no array, set or value of any type", () => {
    // @ts-expect-error: the items are not arrays.
    holding(array(integer()));
    // @ts-expect-error: the items are not sets.
    holding(set(integer()));
    // @ts-expect-error: the items are not of any type.
    holding(any());
  });
});

describe("a set", () => {
  it("is written from what setOf put in order, and not from an array as it comes", () => {
    const tagged = schema("Tagged", { tags: set(string()) });
    const data: DataOf<typeof tagged> = { tags: setOf(["b", "a"]) };
    expectTypeOf(data.tags).toExtend<readonly string[]>();
    // @ts-expect-error: an array is in no order that a set keeps.
    const unordered: DataOf<typeof tagged> = { tags: ["b", "a"] };
    expectTypeOf(unordered).toExtend<{ readonly tags: readonly string[] }>();
  });
});
