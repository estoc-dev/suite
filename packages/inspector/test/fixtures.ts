import type { Blob, Link, Reader } from "@estoc/object";

export function readerOf(...blobs: readonly Blob<unknown>[]): Reader {
  return new Map<Link<unknown>, Blob<unknown>>(blobs.map((blob) => [blob.link, blob]));
}
