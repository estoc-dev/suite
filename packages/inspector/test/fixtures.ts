import { type Blob, Closure, type Link, type Reader, TaggedObject } from "@estoc/object";

export function readerOf(...blobs: readonly Blob[]): Reader {
  return new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));
}

export function objectWithBlobs(object: TaggedObject, ...blobs: readonly Blob[]): TaggedObject {
  return new TaggedObject(object, new Closure(object, blobs));
}
