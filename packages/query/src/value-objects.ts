import { digestOf, encodeObject, isLink, type Link, linkOf } from "@estoc/object";
import { boolean, bytes, integer, schema, string } from "@estoc/schema";
import type { VariantOf } from "./collection-at.ts";

export type ComparedValue = Link<unknown> | string | number | boolean;

/**
 * - why: each is named by the type of the field it is compared with, as `typeNameOf` names that of a field.
 * - why: a link is compared by its digest, written as bytes and not as a link. A link would take the blob it
 *   names into the closure of the query, and what declares a query may hold no more of that blob than its link.
 */
export const valueSchemas = {
  link: schema("Link Digest", { digest: bytes() }),
  string: schema("String", { string: string() }),
  integer: schema("Integer", { integer: integer() }),
  boolean: schema("Boolean", { boolean: boolean() }),
};

export type ValueObject = VariantOf<typeof valueSchemas>;

export const comparedTypes: readonly string[] = Object.keys(valueSchemas);

/** why: a link is a string as well, so the type of the field tells whether a string given is a link or a string. */
export function valueObjectOf(value: ComparedValue, fieldType: string): ValueObject {
  if (typeof value === "string")
    return fieldType === "link" && isLink(value)
      ? { of: "link", object: encodeObject(valueSchemas.link, { digest: digestOf(value) }) }
      : { of: "string", object: encodeObject(valueSchemas.string, { string: value }) };
  if (typeof value === "number")
    return { of: "integer", object: encodeObject(valueSchemas.integer, { integer: value }) };
  if (typeof value === "boolean")
    return { of: "boolean", object: encodeObject(valueSchemas.boolean, { boolean: value }) };
  throw new Error("what is compared is a link, a string, an integer or a boolean, and the value given is none");
}

export function valueHeldBy(value: ValueObject): ComparedValue {
  switch (value.of) {
    case "link":
      return linkOf(value.object.data.digest);
    case "string":
      return value.object.data.string;
    case "integer":
      return value.object.data.integer;
    case "boolean":
      return value.object.data.boolean;
  }
}
