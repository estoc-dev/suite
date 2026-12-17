import { SchemaObject, schemaRoot, TaggedObject } from "@estoc/object";
import { expect, test } from "vitest";
import { array, date, integer, link, optional, schema, set, string, unixMilliseconds } from "../src/index.ts";

test("a schema is the object of its title and its fields, of the schema root", () => {
  const note = schema("Note", {
    text: string(),
    parents: array(link()),
    at: optional(unixMilliseconds()),
    edits: array(unixMilliseconds()),
    tags: set(string()),
    day: date(),
    size: integer(),
  });
  const object = new TaggedObject(note);
  expect(object.descriptor).toBe(schemaRoot.link);
  const { title, fields } = new SchemaObject(object);
  expect({ title, fields }).toEqual({
    title: "Note",
    fields: {
      text: { type: "string" },
      parents: { type: "array", items: { type: "link" } },
      at: { type: "integer", format: "unix-milliseconds", optional: true },
      edits: { type: "array", items: { type: "integer", format: "unix-milliseconds" } },
      tags: { type: "set", items: { type: "string" } },
      day: { type: "string", format: "date" },
      size: { type: "integer" },
    },
  });
});
