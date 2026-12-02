import { type EncodedObject, encodeObject, type Link, LinkValue, namedSchemaAt } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";

/**
 * must: anyone can encode an object of this schema, so a Record counts only for where it is: a store
 * writes the Records it encodes itself and refuses every other.
 */
export const recordSchema = schema("Record", { object: link<EncodedObject>() });

export type RecordData = DataOf<typeof recordSchema>;

export type RecordObject = EncodedObject<RecordData>;

export function recordOf(statement: Link<EncodedObject>): RecordObject {
  return encodeObject(recordSchema, { object: new LinkValue(statement) });
}

export function isRecord(link: Link<unknown>, bytes: Uint8Array): boolean {
  return namedSchemaAt(link, bytes) === recordSchema.link;
}
