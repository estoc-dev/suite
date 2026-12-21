import { type Blob, type DataObject, encodeObject, Reference } from "@estoc/object";
import { type Rows, recordedStatements } from "@estoc/query";
import { link, schema, type UnixMilliseconds, unixMilliseconds } from "@estoc/schema";

export const writtenObjectSchema = schema("Written Object", { object: link(), at: unixMilliseconds() });

export type WrittenObject = DataObject<typeof writtenObjectSchema>;

export function writtenObjectsOf(
  objects: Iterable<Blob>,
  at: UnixMilliseconds,
): { readonly statements: WrittenObject[] } {
  return {
    statements: Array.from(objects, (object) =>
      encodeObject(writtenObjectSchema, { object: Reference.fromBlob(object), at }),
    ),
  };
}

export const recordedWrittenObjects: Rows<typeof writtenObjectSchema> = recordedStatements.rowsOf(writtenObjectSchema);
