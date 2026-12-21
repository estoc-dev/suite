import { type Blob, type DataObject, encodeObject, Reference, type TaggedObject, tryDecodeObject } from "@estoc/object";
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
  return tryDecodeObject(blob)?.type === recordSchema.link;
}
