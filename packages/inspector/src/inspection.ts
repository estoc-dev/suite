import {
  type Bytes,
  blobAt,
  decodeSchema,
  type EncodedObject,
  isValueMap,
  type Link,
  LinkValue,
  type ObjectValue,
  objectValueOf,
  type Reader,
  type Schema,
  type SchemaObject,
  type Value,
  type ValueMap,
} from "@estoc/object";

export interface DataLink {
  readonly path: string;
  readonly link: Link<unknown>;
}

export type NamedSchema =
  | { readonly kind: "absent"; readonly link: Link<unknown> }
  | { readonly kind: "refused"; readonly link: Link<unknown>; readonly error: unknown }
  | {
      readonly kind: "schema";
      readonly link: Link<Schema>;
      readonly title: string;
      readonly fields: SchemaObject["fields"] | undefined;
      readonly problems: readonly string[];
    };

/**
 * must: `links` come as walking `data` meets them, which is not always the order of the bytes, as
 * JavaScript lists a member named `10` before one named `a`; read no byte order from them.
 */
export type Inspection =
  | { readonly kind: "absent"; readonly link: Link<unknown> }
  | { readonly kind: "bytes"; readonly link: Link<unknown>; readonly blob: Bytes<unknown> }
  | {
      readonly kind: "object";
      readonly link: Link<unknown>;
      readonly blob: Bytes<EncodedObject>;
      readonly data: ValueMap;
      readonly links: readonly DataLink[];
      readonly schema: NamedSchema;
    };

/**
 * must: this reads whatever is there by the schema the blob names, so a title is the one its schema gave
 * itself and data that fits says only that its shape is right; whose the object is, and whether a
 * signature verifies, is for the caller to settle.
 */
export async function inspect(link: Link<unknown>, reader: Reader): Promise<Inspection> {
  const blob = await blobAt(reader, link);
  if (blob === undefined) return { kind: "absent", link };
  let object: ObjectValue;
  try {
    object = objectValueOf(blob);
  } catch {
    return { kind: "bytes", link, blob };
  }
  const schema = namedSchema(object, await blobAt(reader, object.schema));
  return { kind: "object", link, blob, data: object.data, links: Array.from(linksAt(object.data, "#")), schema };
}

function namedSchema({ schema: link, data }: ObjectValue, blob: Bytes<never> | undefined): NamedSchema {
  if (blob === undefined) return { kind: "absent", link };
  try {
    const schema = decodeSchema(blob);
    return {
      kind: "schema",
      link: schema.link,
      title: schema.title,
      fields: "fields" in schema ? schema.fields : undefined,
      problems: schema.problemsIn(data),
    };
  } catch (error) {
    return { kind: "refused", link, error };
  }
}

function* linksAt(value: Value, path: string): Generator<DataLink> {
  if (value instanceof LinkValue) yield { path, link: value.link };
  else if (Array.isArray(value))
    for (const [index, item] of (value as readonly Value[]).entries()) yield* linksAt(item, `${path}/${index}`);
  else if (isValueMap(value))
    for (const [name, member] of Object.entries(value)) yield* linksAt(member, `${path}/${name}`);
}
