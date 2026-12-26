import { type Blob, type DataObject, encodeObject, Reference } from "@estoc/object";
import type { Rows } from "@estoc/query";
import { statements } from "@estoc/record";
import { link, schema, type UnixMilliseconds, unixMilliseconds } from "@estoc/schema";

export const writtenObjectSchema = schema("Written Object", { object: link(), at: unixMilliseconds() });

export type WrittenObject = DataObject<typeof writtenObjectSchema>;

export function writtenObjectsOf(objects: Iterable<Blob>, at: UnixMilliseconds): WrittenObject[] {
  return Array.from(objects, (object) => encodeObject(writtenObjectSchema, { object: Reference.fromBlob(object), at }));
}

export const recordedWrittenObjects: Rows<typeof writtenObjectSchema> = statements.rowsOf(writtenObjectSchema);
