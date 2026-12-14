import { type Bytes, encodeObject, LinkValue, type TypedObject, untypedObjectOf } from "@estoc/object";
import { type DataOf, integer, link, optional, schema } from "@estoc/schema";

export const linkSchema = schema("Link", { link: link() });

/**
 * why: written apart from the data of `linkSchema`, as rows of Link given of a collection link to its members,
 * and a row of Link read of a blob tells nothing of what it links to.
 */
export type LinkData<T = unknown> = { readonly link: LinkValue<T> };

/**
 * must: a queryable gives a blob the count of the blobs held up to it and with it under `place`, so a blob
 * is of each snapshot of at least that many. The store tells it, and the bytes do not.
 */
export const placedBlobSchema = schema("Placed Blob", {
  blob: link(),
  place: integer(),
  size: integer(),
  schema: optional(link()),
});

export type PlacedBlobData = DataOf<typeof placedBlobSchema>;

/** must: `place` is the place of `blob` among the blobs of the store that holds it. */
export function placedBlobOf(blob: Bytes<unknown>, place: number): TypedObject<PlacedBlobData> {
  const descriptor = untypedObjectOf(blob)?.descriptor;
  return encodeObject(placedBlobSchema, {
    blob: new LinkValue(blob.link),
    place,
    size: blob.bytes.length,
    ...(descriptor === undefined ? {} : { schema: new LinkValue(descriptor) }),
  });
}
