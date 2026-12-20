import { type Blob, type DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { type Rows, recordedStatements } from "@estoc/query";
import { link, schema, type UnixMilliseconds, unixMilliseconds } from "@estoc/schema";

export const writtenObjectSchema = schema("Written Object", { object: link(), at: unixMilliseconds() });

export type WrittenObject = DataObject<typeof writtenObjectSchema>;

export function writtenObjectsOf(
  objects: Iterable<Link<unknown>>,
  at: UnixMilliseconds,
): { readonly statements: Link<WrittenObject>[]; readonly blobs: Blob[] } {
  const statements = Array.from(objects, (object) =>
    encodeObject(writtenObjectSchema, { object: new LinkValue(object), at }),
  );
  return {
    statements: statements.map(({ link }) => link),
    blobs: [...statements, ...writtenObjectSchema.blobs],
  };
}

export const recordedWrittenObjects: Rows<typeof writtenObjectSchema> = recordedStatements.rowsOf(writtenObjectSchema);
