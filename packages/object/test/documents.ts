import { encodeSchema, type FieldSchema, type SchemaDocument } from "../src/index.ts";

export const documentHolding = (title: string, ...names: string[]): SchemaDocument => ({
  title,
  fields: Object.fromEntries(names.map((name) => [name, { type: "string" }])),
});

export const schemaTaking = (...names: string[]): FieldSchema =>
  encodeSchema({
    title: "Texts",
    fields: Object.fromEntries(names.map((name) => [name, { type: "string", optional: true }])),
  });
