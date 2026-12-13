import type { Bytes, Link, Reader } from "@estoc/object";

export function readerOf(...blobs: readonly Bytes<unknown>[]): Reader {
  return new Map<Link<unknown>, Bytes<unknown>>(blobs.map((blob) => [blob.link, blob]));
}
