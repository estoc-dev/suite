import {
  type Blob,
  DecodedObject,
  decodeBlob,
  type Link,
  MisfitObject,
  ObjectValue,
  objectFormat,
  Reference,
  type Scope,
  schemaRoot,
  TaggedObject,
  type Value,
  type ValueMap,
} from "@estoc/object";
import { array, integer, link, optional, schema, set, string, unixMilliseconds } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { fieldTableOf, type Slot } from "../src/field-table.ts";
import { inspectObject } from "../src/inspection.ts";
import { objectWithBlobs } from "./fixtures.ts";

const noBlobs: Scope = { get: async () => undefined };

const noteSchema = schema("Note", {
  text: string(),
  replies: array(link()),
  more: optional(string()),
  at: optional(integer()),
});
const photoBlob = decodeBlob(new TextEncoder().encode("a photo"));
const photo = Reference.fromBlob(photoBlob);

async function inspectionOf(data: ValueMap, schemaLink: Link<unknown> = noteSchema.link, ...others: readonly Blob[]) {
  const object = new TaggedObject(new DecodedObject(objectFormat.encode(new ObjectValue(schemaLink, data))), noBlobs);
  return inspectObject(objectWithBlobs(object, photoBlob, noteSchema, schemaRoot, ...others));
}

async function tableOf(...given: Parameters<typeof inspectionOf>) {
  const table = fieldTableOf(await inspectionOf(...given));
  if (table === undefined) throw new Error("the data is not read as fields");
  return table;
}

const slot = (
  value: Value | undefined,
  problems: readonly string[] = [],
  parts: Slot["parts"] = [],
  meaning?: string,
): Slot => ({ value, meaning, problems, parts });

function* problemsAt({ problems, parts }: Slot): Generator<string> {
  yield* problems;
  for (const part of parts) yield* problemsAt(part.slot);
}

const problemsIn = (rows: readonly { readonly slot: Slot }[]) =>
  rows.flatMap((row) => Array.from(problemsAt(row.slot)));

describe("the rows of an object", () => {
  it("are the members of its data as the data orders them, each with its field of the schema", async () => {
    const { rows } = await tableOf({ text: "a note", replies: [], at: 7 });
    expect(rows.slice(0, 3)).toEqual([
      { name: "at", field: { type: "integer", optional: true }, slot: slot(7) },
      { name: "text", field: { type: "string" }, slot: slot("a note") },
      { name: "replies", field: { type: "array", items: { type: "link" } }, slot: slot([]) },
    ]);
  });

  it("end with the fields that the data leaves out as the schema orders them, an optional one with no problem", async () => {
    const { rows } = await tableOf({ replies: [] });
    expect(rows.slice(1)).toEqual([
      { name: "at", field: { type: "integer", optional: true }, slot: slot(undefined) },
      { name: "more", field: { type: "string", optional: true }, slot: slot(undefined) },
      { name: "text", field: { type: "string" }, slot: slot(undefined, ["left out"]) },
    ]);
  });

  it("give a member that the schema does not name with no field, and say so", async () => {
    const { rows } = await tableOf({ text: "a note", replies: [], title: "Hello" });
    expect(rows.find((row) => row.name === "title")).toEqual({
      name: "title",
      field: undefined,
      slot: slot("Hello", ["not a field of the schema"]),
    });
  });

  it("give the problem of a value where the value is: at the item of an array, and not at the array", async () => {
    const { rows } = await tableOf({ text: 7, replies: [photo, "a reply"] });
    expect(rows.map((row) => row.slot).slice(0, 2)).toEqual([
      slot(7, ["not a string"]),
      slot(
        [photo, "a reply"],
        [],
        [
          { key: "0", slot: slot(photo) },
          { key: "1", slot: slot("a reply", ["not a link"]) },
        ],
      ),
    ]);
  });

  it("give the members of a map by name, and what they hold in turn", async () => {
    const { rows } = await tableOf({ text: "a note", replies: [], more: { files: [{ photo }] } });
    expect(rows.find((row) => row.name === "more")?.slot.parts).toEqual([
      {
        key: "files",
        slot: slot([{ photo }], [], [{ key: "0", slot: slot({ photo }, [], [{ key: "photo", slot: slot(photo) }]) }]),
      },
    ]);
  });

  it.each([
    ["an array", array],
    ["a set", set],
  ])(
    "give the meaning of a value whose field has a format, and of each item of %s whose items have one",
    async (_, holding) => {
      const logSchema = schema("Log", { at: unixMilliseconds(), seen: holding(unixMilliseconds()), count: integer() });
      const { rows } = await tableOf(
        { at: 1763078400000, seen: [0, 1], count: 2 },
        logSchema.link,
        logSchema,
        schemaRoot,
      );
      expect(rows.map((row) => row.slot)).toEqual([
        slot(1763078400000, [], [], "2025-11-14T00:00:00.000Z"),
        slot(
          [0, 1],
          [],
          [
            { key: "0", slot: slot(0, [], [], "1970-01-01T00:00:00.000Z") },
            { key: "1", slot: slot(1, [], [], "1970-01-01T00:00:00.001Z") },
          ],
        ),
        slot(2),
      ]);
    },
  );

  it("hold at the items of a set the problems of their order, beside an item of another type", async () => {
    const tagged = schema("Tagged", { tags: set(string()) });
    const { rows } = await tableOf({ tags: ["b", "a", "a", 7] }, tagged.link, tagged, schemaRoot);
    expect(rows.flatMap((row) => row.slot.parts.map(({ slot }) => slot.problems))).toEqual([
      [],
      ["held after an item that its bytes come before"],
      ["held twice, and a set holds each item once"],
      ["not a string"],
    ]);
  });

  it("hold at an item of a set the problem of its order", async () => {
    const tagged = schema("Tagged", { tags: set(string()) });
    const { rows } = await tableOf({ tags: ["b", "a", "a"] }, tagged.link, tagged, schemaRoot);
    expect(rows.map((row) => row.slot)).toEqual([
      slot(
        ["b", "a", "a"],
        [],
        [
          { key: "0", slot: slot("b") },
          { key: "1", slot: slot("a", ["held after an item that its bytes come before"]) },
          { key: "2", slot: slot("a", ["held twice, and a set holds each item once"]) },
        ],
      ),
    ]);
  });

  it("hold each problem at one slot", async () => {
    const misfit = await inspectionOf({ replies: [photo, "a reply", 7], title: "Hello", at: "now" });
    assert.instanceOf(misfit, MisfitObject);
    const table = fieldTableOf(misfit);
    expect(problemsIn(table?.rows ?? []).toSorted()).toEqual(misfit.problems.map(({ message }) => message).toSorted());
    expect(misfit.problems).toHaveLength(5);
  });

  it("hold each problem at its own value, where the name of a field reads as the place of another", async () => {
    const named = schema("Named", { a: array(string()), "a/0": string(), label: string(), "label: detail": string() });
    const { rows } = await tableOf(
      { a: ["valid nested text"], "a/0": 7, label: "valid field text", "label: detail": 8 },
      named.link,
      named,
      schemaRoot,
    );
    expect(Object.fromEntries(rows.map(({ name, slot }) => [name, slot]))).toEqual({
      a: slot(["valid nested text"], [], [{ key: "0", slot: slot("valid nested text") }]),
      "a/0": slot(7, ["not a string"]),
      label: slot("valid field text"),
      "label: detail": slot(8, ["not a string"]),
    });
  });

  it("are typed where the schema has fields, also where it has none of those that the data holds", async () => {
    const nothing = schema("Nothing", {});
    expect(await tableOf({ text: "a note", replies: [] })).toMatchObject({ isTyped: true });
    expect(await tableOf({ text: "a note" }, nothing.link, nothing, schemaRoot)).toMatchObject({ isTyped: true });
  });

  it("are not typed for a schema, and hold each problem of it at the part of a field that it is of", async () => {
    const { rows, isTyped } = await tableOf(
      { title: "Float", fields: { value: { type: "float" }, tags: { type: "array" } } },
      schemaRoot.link,
    );
    expect(isTyped).toBe(false);
    expect(rows).toEqual([
      { name: "title", field: undefined, slot: slot("Float") },
      {
        name: "fields",
        field: undefined,
        slot: slot(
          { value: { type: "float" }, tags: { type: "array" } },
          [],
          [
            {
              key: "tags",
              slot: slot(
                { type: "array" },
                ["does not say what its items are"],
                [{ key: "type", slot: slot("array") }],
              ),
            },
            {
              key: "value",
              slot: slot(
                { type: "float" },
                [],
                [
                  {
                    key: "type",
                    slot: slot("float", ["not one of array, set, link, bytes, integer, string, boolean"]),
                  },
                ],
              ),
            },
          ],
        ),
      },
    ]);
  });

  it("are the title and the fields of a schema that fits, with no problems", async () => {
    const { rows, isTyped } = await tableOf({ title: "Empty", fields: {} }, schemaRoot.link);
    expect(isTyped).toBe(false);
    expect(rows).toEqual([
      { name: "title", field: undefined, slot: slot("Empty") },
      { name: "fields", field: undefined, slot: slot({}) },
    ]);
  });

  it("end with what a schema leaves out, though the schema root has no fields to name it", async () => {
    const { rows } = await tableOf({ fields: {} }, schemaRoot.link);
    expect(rows).toEqual([
      { name: "fields", field: undefined, slot: slot({}) },
      { name: "title", field: undefined, slot: slot(undefined, ["left out"]) },
    ]);
  });
});

describe("an object whose data is not read as fields", () => {
  const objectBytesHex = (data: string) =>
    `da656f663f82da656f66215820${noteSchema.link.slice("sha256:".length)}${data}`;

  it("has no table when what it names as its schema is not one", async () => {
    const notSchema = new DecodedObject(
      objectFormat.encode(new ObjectValue(noteSchema.link, { text: "a note", replies: [] })),
    );
    expect(fieldTableOf(await inspectionOf({ text: 7 }, notSchema.link, notSchema))).toBeUndefined();
  });

  it("has no table when its data is not a map", async () => {
    const listing = new TaggedObject(
      new DecodedObject(Uint8Array.from(Buffer.from(objectBytesHex("80"), "hex"))),
      noBlobs,
    );
    expect(fieldTableOf(await inspectObject(objectWithBlobs(listing, noteSchema, schemaRoot)))).toBeUndefined();
  });
});
