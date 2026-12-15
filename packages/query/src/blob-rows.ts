import { type Blob, type DataObject, encodeObject, LinkValue, taggedObjectOf } from "@estoc/object";
import { type DataOf, integer, link, optional, schema } from "@estoc/schema";

export const linkSchema = schema("Link", { link: link() });

/**
 * why: written apart from the data of `linkSchema`, as rows of Link given of a collection link to its members,
 * and a row of Link read of a blob tells nothing of what it links to.
 */
export type LinkData<T = unknown> = { readonly link: LinkValue<T> };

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

export type CommittedBlobData = DataOf<typeof committedBlobSchema>;

/** must: `revision` is the first revision of the store that holds `blob`. */
export function committedBlobOf(blob: Blob<unknown>, revision: number): DataObject<CommittedBlobData> {
  const descriptor = taggedObjectOf(blob)?.descriptor;
  return encodeObject(committedBlobSchema, {
    blob: new LinkValue(blob.link),
    revision,
    size: blob.bytes.length,
    ...(descriptor === undefined ? {} : { schema: new LinkValue(descriptor) }),
  });
}
