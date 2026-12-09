import { recordedStatements, type UniformCollection } from "@estoc/collection";
import { type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { type DataOf, link, schema, type UnixMilliseconds, unixMilliseconds } from "@estoc/schema";
import type { Batch } from "@estoc/store";

export const writtenObjectSchema = schema("Written Object", { object: link(), at: unixMilliseconds() });

export type WrittenObjectData = DataOf<typeof writtenObjectSchema>;

export type WrittenObject = EncodedObject<WrittenObjectData>;

export function writtenObjectsOf(
  objects: Iterable<Link<unknown>>,
  at: UnixMilliseconds,
): Required<Pick<Batch, "statements" | "blobs">> {
  const statements = Array.from(objects, (object) =>
    encodeObject(writtenObjectSchema, { object: new LinkValue(object), at }),
  );
  return {
    statements: statements.map(({ link }) => link),
    blobs: [...statements.map(({ bytes }) => bytes), ...writtenObjectSchema.blobs],
  };
}

export const recordedWrittenObjects: UniformCollection<WrittenObjectData> =
  recordedStatements.rowsOf(writtenObjectSchema);
