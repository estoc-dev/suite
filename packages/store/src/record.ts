import { type Blob, type DataObject, DecodedObject, encodeObject, Reference, type TaggedObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";

/**
 * must: anyone can encode an object of this schema, so a Record counts only for where it is: a store
 * writes the Records it encodes itself and no other.
 */
export const recordSchema = schema("Record", { object: link<TaggedObject>() });

export type RecordObject = DataObject<typeof recordSchema>;

export function recordOf(statement: TaggedObject): RecordObject {
  return encodeObject(recordSchema, { object: Reference.fromBlob(statement) });
}

export function isRecord(blob: Blob): boolean {
  return blob instanceof DecodedObject && blob.type === recordSchema.link;
}
