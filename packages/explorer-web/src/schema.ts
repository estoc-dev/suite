import { type Link, type Reader, readBlob, SchemaObject } from "@estoc/object";

export async function readSchemaObject(reader: Reader, link: Link<SchemaObject>): Promise<SchemaObject> {
  return new SchemaObject(await readBlob(reader, link));
}
