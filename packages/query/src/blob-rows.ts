import {
  type Blob,
  type DataObject,
  encodeObject,
  type LinkItem,
  type Reader,
  Reference,
  type SchemaObject,
  TaggedObject,
} from "@estoc/object";
import { integer, link, optional, schema } from "@estoc/schema";

export type LinkRowSchema<T = unknown> = SchemaObject<{
  readonly title: "Link";
  readonly fields: { readonly link: LinkItem<T> };
}>;

/**
 * why: given for what its rows link to and not held as one value, as the bytes are the same for all and the type
 * of the field alone tells what a link leads to.
 */
export const linkSchema = <T = unknown>(): LinkRowSchema<T> => schema("Link", { link: link<T>() });

/**
 * must: a queryable gives a blob under `revision` the first revision of the store that holds it. The store
 * tells it, and the bytes do not.
 */
export const committedBlobSchema = schema("Committed Blob", {
  blob: link(),
  revision: integer(),
  size: integer(),
  schema: optional(link()),
});

export async function committedBlobOf(
  blob: Blob,
  firstRevision: number,
  scope: Reader,
): Promise<DataObject<typeof committedBlobSchema>> {
  const schemaBlob = blob instanceof TaggedObject ? await blob.readLinkedBlob(blob.type, scope) : undefined;
  return encodeObject(committedBlobSchema, {
    blob: Reference.fromBlob(blob),
    revision: firstRevision,
    size: blob.bytes.length,
    ...(schemaBlob === undefined ? {} : { schema: Reference.fromBlob(schemaBlob) }),
  });
}
