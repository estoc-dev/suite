import {
  DataObject,
  type DataOf,
  encodeObject,
  type LinkValue,
  SchemaObject,
  type SetValue,
  setOf,
} from "@estoc/object";
import { assert, describe, expect, expectTypeOf, it } from "vitest";
import {
  array,
  boolean,
  bytes,
  date,
  integer,
  link,
  optional,
  schema,
  set,
  string,
  unixMilliseconds,
} from "../src/index.ts";

const note = schema("Note", {
  text: string(),
  at: integer(),
  key: bytes(),
  counts: array(integer()),
  isDraft: optional(boolean()),
  tags: set(string()),
});

interface Identity extends DataObject<typeof identity> {}
interface SignedIdentity extends DataObject<typeof signedIdentity> {}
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

  it("types a field read of the bytes of a schema as one that may be left out, whether or not that schema says it is optional", () => {
    const post = schema("Post", { title: string(), description: optional(string()) });
    const { title, description } = new SchemaObject(post).fields;
    assert(title?.type === "string" && description?.type === "string");
    const excerpt = schema("Excerpt", { title, description, at: integer() });
    expectTypeOf<DataOf<typeof excerpt>>().toEqualTypeOf<{
      readonly at: number;
      readonly title?: string;
      readonly description?: string;
    }>();
    const excerptWithoutDescription = encodeObject(excerpt, { title: "hello", at: 1 });
    expect(new DataObject(excerptWithoutDescription, excerpt).data).toEqual({ title: "hello", at: 1 });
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
  it("holds items of one type that is no array and no set", () => {
    // @ts-expect-error: the items are not arrays.
    holding(array(integer()));
    // @ts-expect-error: the items are not sets.
    holding(set(integer()));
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

describe("the type of a schema", () => {
  const sent = schema("Sent", { text: string(), at: integer() });
  const sentObject = encodeObject(sent, { text: "hello", at: 1 });
  const takeSent = (object: DataObject<typeof sent>) => object.data.text;

  it("is that of another schema declared of the same title and fields", () => {
    const sentAgain = schema("Sent", { text: string(), at: integer() });
    expectTypeOf(sentAgain).toEqualTypeOf(sent);
    expectTypeOf(takeSent(encodeObject(sentAgain, { text: "hello", at: 1 }))).toBeString();
  });

  it("is not that of a schema of the same fields and another title", () => {
    const received = schema("Received", { text: string(), at: integer() });
    // @ts-expect-error: an object of Received is not one of Sent.
    takeSent(encodeObject(received, { text: "hello", at: 1 }));
  });

  it("is not that of a schema of the same title whose field tells a format, or tells none", () => {
    const sentAtTime = schema("Sent", { text: string(), at: unixMilliseconds() });
    const takeSentAtTime = (object: DataObject<typeof sentAtTime>) => object.data.at;
    // @ts-expect-error: `at` is of a format in this schema and of none in Sent.
    takeSent(encodeObject(sentAtTime, { text: "hello", at: 1 }));
    // @ts-expect-error: `at` is of no format in Sent.
    takeSentAtTime(sentObject);
    const sentOnDay = schema("Sent", { text: date(), at: integer() });
    // @ts-expect-error: `text` is a day in this schema and any string in Sent.
    takeSent(encodeObject(sentOnDay, { text: "2026-10-20", at: 1 }));
  });

  it("is not that of a schema of the same title whose field may be left out, or may not", () => {
    const sentAtAnyTime = schema("Sent", { text: string(), at: optional(integer()) });
    const takeSentAtAnyTime = (object: DataObject<typeof sentAtAnyTime>) => object.data.at;
    // @ts-expect-error: `at` may be left out in this schema and not in Sent.
    takeSent(encodeObject(sentAtAnyTime, { text: "hello" }));
    // @ts-expect-error: `at` may not be left out in Sent.
    takeSentAtAnyTime(sentObject);
  });

  it("takes a schema of the same title that holds a field more", () => {
    const sentTo = schema("Sent", { text: string(), at: integer(), to: optional(string()) });
    expectTypeOf(takeSent(encodeObject(sentTo, { text: "hello", at: 1 }))).toBeString();
  });

  it("is taken where a schema is read of bytes, which tells the compiler none of its fields", () => {
    const takeAny = (object: DataObject) => object.data;
    expectTypeOf(takeAny(sentObject)).toExtend<{ readonly [name: string]: unknown }>();
  });
});
