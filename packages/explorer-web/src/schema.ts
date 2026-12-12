import {
  decodeSchema,
  decodeSchemaObject,
  type Link,
  type Reader,
  readBlob,
  type Schema,
  type SchemaObject,
} from "@estoc/object";

export async function readSchema(reader: Reader, link: Link<Schema>): Promise<Schema> {
  return decodeSchema(await readBlob(reader, link));
}

export async function readSchemaObject(reader: Reader, link: Link<Schema>): Promise<SchemaObject> {
  return decodeSchemaObject(await readBlob(reader, link));
}
