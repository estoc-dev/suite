import { type Blob, Closure, TaggedObject } from "@estoc/object";

export function objectWithBlobs(object: TaggedObject, ...blobs: readonly Blob[]): TaggedObject {
  return new TaggedObject(object, new Closure(object, blobs));
}
