import { type Blob, blobsOf, type DataObject, type Link } from "@estoc/object";

export function distinctBlobsOf(object: DataObject, carried: Iterable<Blob> = []): Blob[] {
  const blobs = new Map<Link<unknown>, Blob>(blobsOf(object).map((blob) => [blob.link, blob]));
  for (const blob of carried) blobs.set(blob.link, blob);
  return [...blobs.values()];
}
