import { type Blob, Closure, type TaggedObject } from "@estoc/object";

export function objectWithBlobs(object: TaggedObject, ...blobs: readonly Blob[]): TaggedObject {
  return new Closure(object, blobs).root;
}
