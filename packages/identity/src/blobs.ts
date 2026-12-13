import type { Bytes, Link, TypedObject } from "@estoc/object";

export function distinctBlobsOf(object: TypedObject, carried: Iterable<Bytes<unknown>> = []): Bytes<unknown>[] {
  const blobs = new Map<Link<unknown>, Bytes<unknown>>([[object.link, object]]);
  for (const blob of object.schema.blobs) blobs.set(blob.link, blob);
  for (const blob of carried) blobs.set(blob.link, blob);
  return [...blobs.values()];
}
