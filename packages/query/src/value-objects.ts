import { encodeObject, LinkValue } from "@estoc/object";
import { boolean, integer, schema, string } from "@estoc/schema";
import { linkSchema } from "./blob-rows.ts";
import type { VariantOf } from "./rows-declared-at.ts";

export type ComparedValue = LinkValue<unknown> | string | number | boolean;

/**
 * why: each is named by the type it holds, as `typeNameOf` names that of a field, so a value is compared with a
 * field of the type that its object is told by.
 */
export const valueSchemas = {
  link: linkSchema,
  string: schema("String", { string: string() }),
  integer: schema("Integer", { integer: integer() }),
  boolean: schema("Boolean", { boolean: boolean() }),
};

export type ValueObject = VariantOf<typeof valueSchemas>;

export const comparedTypes: readonly string[] = Object.keys(valueSchemas);

export function valueObjectOf(value: ComparedValue): ValueObject {
  if (value instanceof LinkValue) return { of: "link", object: encodeObject(valueSchemas.link, { link: value }) };
  if (typeof value === "string") return { of: "string", object: encodeObject(valueSchemas.string, { string: value }) };
  if (typeof value === "number")
    return { of: "integer", object: encodeObject(valueSchemas.integer, { integer: value }) };
  if (typeof value === "boolean")
    return { of: "boolean", object: encodeObject(valueSchemas.boolean, { boolean: value }) };
  throw new Error("what is compared is a link, a string, an integer or a boolean, and the value given is none");
}

export function valueHeldBy(value: ValueObject): ComparedValue {
  switch (value.of) {
    case "link":
      return value.object.data.link;
    case "string":
      return value.object.data.string;
    case "integer":
      return value.object.data.integer;
    case "boolean":
      return value.object.data.boolean;
  }
}
