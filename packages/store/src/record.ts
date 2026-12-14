import {
  type Bytes,
  encodeObject,
  type Link,
  LinkValue,
  type TypedObject,
  type UntypedObject,
  untypedObjectOf,
} from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";

/**
 * must: anyone can encode an object of this schema, so a Record counts only for where it is: a store
 * writes the Records it encodes itself and refuses every other.
 */
export const recordSchema = schema("Record", { object: link<UntypedObject>() });

export type RecordData = DataOf<typeof recordSchema>;

export type RecordObject = TypedObject<RecordData>;

export function recordOf(statement: Link<UntypedObject>): RecordObject {
  return encodeObject(recordSchema, { object: new LinkValue(statement) });
}

export function isRecord(blob: Bytes<unknown>): boolean {
  return untypedObjectOf(blob)?.descriptor === recordSchema.link;
}
