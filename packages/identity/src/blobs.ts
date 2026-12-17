import type { Blob, DataObject, Link } from "@estoc/object";

export function distinctBlobsOf(object: DataObject, carried: Iterable<Blob> = []): Blob[] {
  const blobs = new Map<Link<unknown>, Blob>([[object.link, object]]);
  for (const blob of object.schema.blobs) blobs.set(blob.link, blob);
  for (const blob of carried) blobs.set(blob.link, blob);
  return [...blobs.values()];
}
