import { inspect } from "node:util";
import { describe, expect, it, test } from "vitest";
import { problemsOfData } from "../src/document.ts";
import {
  decodeBlob,
  digestOf,
  encodeSchema,
  type Field,
  type Item,
  LinkValue,
  type SchemaObject,
  setOf,
  type Value,
  type ValueMap,
} from "../src/index.ts";

const schema = (title: string, fields: { readonly [name: string]: Field }) => encodeSchema({ title, fields });
const integer: Item = { type: "integer" };
const string: Item = { type: "string" };
const boolean: Item = { type: "boolean" };
const arrayOf = (items: Item): Field => ({ type: "array", items });
const setHolding = (items: Item): Field => ({ type: "set", items });

const problemsOfHeld = ({ fields }: SchemaObject, data: ValueMap) => Array.from(problemsOfData(data, fields));

const linkTo = (byte: number) => new LinkValue(decodeBlob(Uint8Array.of(byte)).link);
const [link, laterLink] = linkTo(1).link < linkTo(2).link ? [linkTo(1), linkTo(2)] : [linkTo(2), linkTo(1)];
const digest = digestOf(link.link);
const named = (value: Value) => [inspect(value, { breakLength: Number.POSITIVE_INFINITY }), value] as const;

describe.each<[string, Field, readonly Value[], readonly Value[]]>([
  ["an integer", integer, [0, -1, 2 ** 53 - 1, -(2 ** 53 - 1)], [1.5, "1", true, 2 ** 53, -(2 ** 53)]],
  ["bytes", { type: "bytes" }, [new Uint8Array(), Uint8Array.of(0, 255), digest], ["00ff", 0, [0, 255], link]],
  ["a link", { type: "link" }, [link], [link.link, digest, { link: link.link }, {}]],
  ["a string", string, ["", "text", "00ff"], [0, true, ["text"], link, digest, "\ud800"]],
  ["a boolean", boolean, [true, false], [0, "true"]],
  ["an array", arrayOf(string), [[], ["a"], ["b", "a", "a"]], ["a", { 0: "a" }, Uint8Array.of(1)]],
  ["a set", setHolding(string), [[], ["a"], ["a", "b"]], ["a", { 0: "a" }, Uint8Array.of(1)]],
])("%s", (_, type, taken, refused) => {
  const holder = schema("Holder", { value: type });

  it.each(taken.map(named))("takes %s", (_, value) => {
    expect(holder.validate({ value })).toEqual({ value });
  });

  it.each(refused.map(named))("does not take %s", (_, value) => {
    expect(() => holder.validate({ value })).toThrow('["value"]: ');
  });
});

describe.each([
  ["an array", arrayOf],
  ["a set", setHolding],
])("%s", (_, holding) => {
  it("says which of its items does not fit", () => {
    const holder = schema("Holder", { counts: holding(integer) });
    expect(() => holder.validate({ counts: [1, "2"] })).toThrow('["counts","1"]: not an integer');
  });

  it("says every item that does not fit, however many they are", () => {
    const holder = schema("Holder", { rows: holding(string) });
    const problems = problemsOfHeld(holder, { rows: new Array<number>(200_000).fill(0) });
    expect(problems).toHaveLength(200_000);
    expect([problems[0], problems.at(-1)]).toEqual([
      { path: ["rows", "0"], message: "not a string" },
      { path: ["rows", "199999"], message: "not a string" },
    ]);
  });
});

describe("a set", () => {
  it.each<[string, Item, readonly Value[]]>([
    ["integers from zero up, and then those below zero from -1 down", integer, [0, 1, 23, 24, 300, -1, -24, -25, -300]],
    ["strings by the length of their UTF-8, and then by its bytes", string, ["Al", "Bob", "Zoë", "Alice", "alice"]],
    [
      "bytes by their length, and then by what they hold",
      { type: "bytes" },
      [new Uint8Array(), Uint8Array.of(9), Uint8Array.of(0, 0), Uint8Array.of(0, 1)],
    ],
    ["false before true", boolean, [false, true]],
    ["links as their text is ordered", { type: "link" }, [link, laterLink]],
  ])("holds %s", (_, items, held) => {
    const holder = schema("Holder", { value: setHolding(items) });
    expect(problemsOfHeld(holder, { value: held })).toEqual([]);
    expect(setOf(held.toReversed())).toEqual(held);
    for (const [index, item] of held.entries()) {
      const before = held[index - 1];
      if (before !== undefined)
        expect(problemsOfHeld(holder, { value: held.with(index - 1, item).with(index, before) })).toEqual([
          { path: ["value", String(index)], message: "held after an item that its bytes come before" },
        ]);
    }
  });

  it("holds an item once", () => {
    const holder = schema("Holder", { value: setHolding(string) });
    expect(problemsOfHeld(holder, { value: ["a", "b", "b", "c", "c"] })).toEqual([
      { path: ["value", "2"], message: "held twice, and a set holds each item once" },
      { path: ["value", "4"], message: "held twice, and a set holds each item once" },
    ]);
    expect(setOf(["c", "b", "a", "b", "c"])).toEqual(["a", "b", "c"]);
  });

  it("holds an item that does not fit apart from the order of the others", () => {
    const holder = schema("Holder", { value: setHolding(string) });
    expect(problemsOfHeld(holder, { value: ["b", "a", "a", 7] })).toEqual([
      { path: ["value", "3"], message: "not a string" },
      { path: ["value", "1"], message: "held after an item that its bytes come before" },
      { path: ["value", "2"], message: "held twice, and a set holds each item once" },
    ]);
    expect(problemsOfHeld(holder, { value: ["b", 7, "a"] })).toEqual([
      { path: ["value", "1"], message: "not a string" },
      { path: ["value", "2"], message: "held after an item that its bytes come before" },
    ]);
  });

  it.each<[string, Item, Value, string]>([
    [
      "an integer",
      integer,
      2 ** 53,
      "of magnitude beyond 2^53 - 1, the bound of the integers this implementation holds",
    ],
    ["a string", string, "\ud800", "holds a lone surrogate, which no string of an object does"],
  ])("says where %s that has no encoding is, alone or among others", (_, items, unheld, problem) => {
    const holder = schema("Holder", { value: setHolding(items), more: string });
    expect(problemsOfHeld(holder, { value: [unheld] })).toEqual([
      { path: ["more"], message: "left out" },
      { path: ["value", "0"], message: problem },
    ]);
    const fitting = items.type === "integer" ? 0 : "";
    expect(problemsOfHeld(holder, { value: [fitting, unheld] })).toEqual([
      { path: ["more"], message: "left out" },
      { path: ["value", "1"], message: problem },
    ]);
  });

  it("holds each of two bytes that are equal once, though they are two arrays", () => {
    expect(setOf([Uint8Array.of(1), Uint8Array.of(1)])).toEqual([Uint8Array.of(1)]);
    expect(setOf([linkTo(1), linkTo(1)])).toHaveLength(1);
  });
});

describe("the data of an object", () => {
  const note = schema("Note", { text: string, at: integer, isDraft: { type: "boolean", optional: true } });

  it("fits with every field, and with an optional one left out", () => {
    expect(note.validate({ text: "", at: 0, isDraft: true })).toEqual({ text: "", at: 0, isDraft: true });
    expect(note.validate({ text: "", at: 0 })).toEqual({ text: "", at: 0 });
  });

  it("does not fit with a field left out that is not optional", () => {
    expect(() => note.validate({ text: "" })).toThrow('["at"]: left out');
  });

  it("does not fit with a member that is no field", () => {
    expect(() => note.validate({ text: "", at: 0, more: 1 })).toThrow('["more"]: not a field of the schema');
  });

  it("does not fit with an optional field that holds another type", () => {
    expect(() => note.validate({ text: "", at: 0, isDraft: 0 })).toThrow('["isDraft"]: not a boolean');
  });

  it("is told everything that does not fit, each member that is no field and then the fields in the order the schema lists them", () => {
    expect(() => note.validate({ text: 1, more: 1 })).toThrow(
      '["more"]: not a field of the schema; ["at"]: left out; ["text"]: not a string',
    );
  });
});

test("a name every object inherits is a field or a member only where it is written", () => {
  const note = schema("Note", { text: string });
  expect(() => note.validate({ text: "", constructor: "" })).toThrow('["constructor"]: not a field');
  const named = schema("Named", { constructor: string });
  expect(() => named.validate({})).toThrow('["constructor"]: left out');
});
