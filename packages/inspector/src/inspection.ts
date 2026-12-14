import {
  type Bytes,
  blobAt,
  fieldsOf,
  type Link,
  problemsOfDocument,
  type Reader,
  rootText,
  SchemaObject,
  schemaRoot,
  type TypedObject,
  type UntypedObject,
  untypedObjectOf,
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
  | { readonly kind: "bytes"; readonly link: Link<unknown>; readonly blob: Bytes<unknown> }
  | {
      readonly kind: "object";
      readonly link: Link<unknown>;
      readonly blob: Bytes<TypedObject>;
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
  const object = untypedObjectOf(blob);
  if (object === undefined) return { kind: "bytes", link, blob };
  const fields = fieldsIn(object);
  const data = "data" in fields ? fields.data : undefined;
  return { kind: "object", link, blob, data, links: object.links, schema: await namedSchema(object, fields, reader) };
}

type Fields = { readonly data: ValueMap } | { readonly problem: string };

function fieldsIn(object: UntypedObject): Fields {
  try {
    return { data: fieldsOf(object) };
  } catch (error) {
    return { problem: `#: ${error instanceof Error ? error.message : String(error)}` };
  }
}

function problemsIn(fields: Fields, problemsOfData: (data: ValueMap) => Iterable<string>): string[] {
  return "data" in fields ? Array.from(problemsOfData(fields.data)) : [fields.problem];
}

async function namedSchema({ descriptor: link }: UntypedObject, fields: Fields, reader: Reader): Promise<NamedSchema> {
  if (link === schemaRoot.link)
    return { kind: "root", link, title: rootText, problems: problemsIn(fields, problemsOfDocument) };
  const blob = await blobAt(reader, link);
  if (blob === undefined) return { kind: "absent", link };
  try {
    const schema = new SchemaObject(blob);
    return {
      kind: "schema",
      link: schema.link,
      title: schema.title,
      fields: schema.fields,
      problems: problemsIn(fields, (data) => schema.problemsIn(data)),
    };
  } catch (error) {
    return { kind: "refused", link, error };
  }
}
