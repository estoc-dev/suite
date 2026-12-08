import { objectFormat, rootSchema, schemaOf } from "@estoc/object";
import { expect, test } from "vitest";
import { any, array, date, integer, link, optional, schema, set, string, unixMilliseconds } from "../src/index.ts";

test("a schema is the object of its title and its fields, written to the root schema", () => {
  const note = schema("Note", {
    text: string(),
    parents: array(link()),
    at: optional(unixMilliseconds()),
    edits: array(unixMilliseconds()),
    tags: set(string()),
    day: date(),
    size: integer(),
    more: any(),
  });
  expect(schemaOf(note.bytes)).toBe(rootSchema.link);
  expect(objectFormat.decode(note.bytes).data).toEqual({
    title: "Note",
    fields: {
      text: { type: "string" },
      parents: { type: "array", items: { type: "link" } },
      at: { type: "integer", format: "unix-milliseconds", optional: true },
      edits: { type: "array", items: { type: "integer", format: "unix-milliseconds" } },
      tags: { type: "set", items: { type: "string" } },
      day: { type: "string", format: "date" },
      size: { type: "integer" },
      more: { type: "any" },
    },
  });
});
