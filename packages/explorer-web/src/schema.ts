import {
  decodeFieldSchema,
  decodeSchema,
  type FieldSchema,
  type Link,
  type Reader,
  readBlob,
  type Schema,
} from "@estoc/object";

export async function readSchema(reader: Reader, link: Link<Schema>): Promise<Schema> {
  return decodeSchema(await readBlob(reader, link));
}

export async function readFieldSchema(reader: Reader, link: Link<Schema>): Promise<FieldSchema> {
  return decodeFieldSchema(await readBlob(reader, link));
}
