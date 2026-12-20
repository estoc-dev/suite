import { encodeSchema, type SchemaDocument, type SchemaObject } from "../src/index.ts";

export const documentHolding = (title: string, ...names: string[]): SchemaDocument => ({
  title,
  fields: Object.fromEntries(names.map((name) => [name, { type: "string" }])),
});

export function schemaTaking(...names: string[]): SchemaObject {
  const document: SchemaDocument = {
    title: "Texts",
    fields: Object.fromEntries(names.map((name) => [name, { type: "string", optional: true }])),
  };
  return encodeSchema(document);
}
