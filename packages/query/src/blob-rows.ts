import {
  type Blob,
  type DataObject,
  encodeObject,
  type LinkItem,
  LinkValue,
  type SchemaObject,
  taggedObjectOf,
} from "@estoc/object";
import { integer, link, optional, schema } from "@estoc/schema";

export const linkSchema = schema("Link", { link: link() });

/**
 * why: written apart from the type of `linkSchema`, as rows of Link given of a collection link to its members,
 * and a row of Link read of a blob tells nothing of what it links to.
 */
export type LinkRowSchema<T = unknown> = SchemaObject<{
  readonly title: "Link";
  readonly fields: { readonly link: LinkItem<T> };
}>;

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

export function committedBlobOf(blob: Blob, firstRevision: number): DataObject<typeof committedBlobSchema> {
  const descriptor = taggedObjectOf(blob)?.descriptor;
  return encodeObject(committedBlobSchema, {
    blob: new LinkValue(blob.link),
    revision: firstRevision,
    size: blob.bytes.length,
    ...(descriptor === undefined ? {} : { schema: new LinkValue(descriptor) }),
  });
}
