import { type Blob, Closure, type DecodedObject, type TaggedObject } from "@estoc/object";
import type { InspectorPage } from "../src/index.ts";

export function objectWithBlobs(object: DecodedObject, ...blobs: readonly Blob[]): TaggedObject {
  return new Closure(object, blobs).root;
}

export const inspectorPage: InspectorPage = {
  frameScript: "",
  blobSourceName: "the store",
  addressOf: (link) => `#${link}`,
};
