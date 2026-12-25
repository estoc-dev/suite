import { type DataObject, encodeObject, Reference, type TaggedObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";

/**
 * must: anyone can encode an object of this schema, so a Record counts only where it is a root of the store,
 * which is where what records a statement puts it.
 */
export const recordSchema = schema("Record", { object: link<TaggedObject>() });

export type RecordObject = DataObject<typeof recordSchema>;

export function recordOf(statement: TaggedObject): RecordObject {
  return encodeObject(recordSchema, { object: Reference.fromBlob(statement) });
}
