import type { Blob, Link, Reader } from "@estoc/object";

export function readerOf(...blobs: readonly Blob[]): Reader {
  return new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));
}
