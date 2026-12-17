import {
  AbsentBlob,
  type Blob,
  blobAt,
  type Link,
  type Reader,
  RefusedSchema,
  readSchemaOf,
  type Schema,
  SchemaObject,
  type TaggedObject,
  taggedObjectOf,
  type ValueMap,
} from "@estoc/object";

export type NamedSchema =
  | { readonly kind: "absent"; readonly link: Link<unknown> }
  | { readonly kind: "refused"; readonly link: Link<unknown>; readonly error: unknown }
  | {
      readonly kind: "root";
      readonly link: Link<unknown>;
      readonly title: string;
      readonly problems: readonly string[];
    }
  | {
      readonly kind: "schema";
      readonly link: Link<SchemaObject>;
      readonly title: string;
      readonly fields: SchemaObject["fields"];
      readonly problems: readonly string[];
    };

export type Inspection =
  | { readonly kind: "absent"; readonly link: Link<unknown> }
  | { readonly kind: "bytes"; readonly link: Link<unknown>; readonly blob: Blob<unknown> }
  | {
      readonly kind: "object";
      readonly link: Link<unknown>;
      readonly blob: Blob<TaggedObject>;
      readonly data: ValueMap | undefined;
      readonly links: readonly Link<unknown>[];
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
  const object = taggedObjectOf(blob);
  if (object === undefined) return { kind: "bytes", link, blob };
  const schemaResult = await schemaOf(object, reader);
  if (!("schema" in schemaResult))
    return { kind: "object", link, blob: object, data: undefined, links: object.links, schema: schemaResult };
  const { data, problems } = dataRead(object, schemaResult.schema);
  return {
    kind: "object",
    link,
    blob: object,
    data,
    links: object.links,
    schema: namedSchema(schemaResult.schema, problems),
  };
}

type UnreadSchema = Extract<NamedSchema, { readonly kind: "absent" | "refused" }>;

async function schemaOf(object: TaggedObject, reader: Reader): Promise<{ readonly schema: Schema } | UnreadSchema> {
  const link = object.descriptor;
  try {
    return { schema: await readSchemaOf(reader, object) };
  } catch (error) {
    if (error instanceof AbsentBlob && error.link === link) return { kind: "absent", link };
    if (error instanceof RefusedSchema) return { kind: "refused", link, error };
    throw error;
  }
}

function dataRead(object: TaggedObject, schema: Schema): { data: ValueMap | undefined; problems: string[] } {
  try {
    const data = schema.dataOf(object);
    return { data, problems: schema.problemsIn(data) };
  } catch (error) {
    return { data: undefined, problems: [`#: ${error instanceof Error ? error.message : String(error)}`] };
  }
}

function namedSchema(schema: Schema, problems: readonly string[]): NamedSchema {
  return schema instanceof SchemaObject
    ? { kind: "schema", link: schema.link, title: schema.title, fields: schema.fields, problems }
    : { kind: "root", link: schema.link, title: schema.title, problems };
}
