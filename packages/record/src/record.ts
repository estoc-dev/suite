import { type Blob, type DataObject, DecodedObject, encodeObject, Reference, type TaggedObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";

/**
 * must: anyone can encode an object of this schema, so a Record counts only where it is among the roots of
 * a store, and what commits to a store gives one as a root only to record the statement it links to.
 */
export const recordSchema = schema("Record", { object: link<TaggedObject>() });

export type RecordObject = DataObject<typeof recordSchema>;

export function recordOf(statement: TaggedObject): RecordObject {
  return encodeObject(recordSchema, { object: Reference.fromBlob(statement) });
}

export function isRecord(blob: Blob): blob is DecodedObject {
  return blob instanceof DecodedObject && blob.type === recordSchema.link;
}
