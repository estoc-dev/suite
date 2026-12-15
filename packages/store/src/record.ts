import {
  type Bytes,
  type DataObject,
  encodeObject,
  type Link,
  LinkValue,
  type TaggedObject,
  taggedObjectOf,
} from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";

/**
 * must: anyone can encode an object of this schema, so a Record counts only for where it is: a store
 * writes the Records it encodes itself and refuses every other.
 */
export const recordSchema = schema("Record", { object: link<TaggedObject>() });

export type RecordData = DataOf<typeof recordSchema>;

export type RecordObject = DataObject<RecordData>;

export function recordOf(statement: Link<TaggedObject>): RecordObject {
  return encodeObject(recordSchema, { object: new LinkValue(statement) });
}

export function isRecord(blob: Bytes<unknown>): boolean {
  return taggedObjectOf(blob)?.descriptor === recordSchema.link;
}
