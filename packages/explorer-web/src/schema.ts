import { type Link, type Reader, readBlob, SchemaObject, TaggedObject } from "@estoc/object";

export async function readSchemaObject(reader: Reader, link: Link<SchemaObject>): Promise<SchemaObject> {
  return new SchemaObject(new TaggedObject(await readBlob(reader, link)));
}
