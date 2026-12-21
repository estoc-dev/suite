import { Blob, Closure, TaggedObject } from "@estoc/object";
import { type CurveScheme, ed25519, eip191, solanaOffchain } from "../src/index.ts";

export const schemes: readonly CurveScheme[] = [ed25519, eip191, solanaOffchain];
export const byLink = (blobs: Iterable<Blob>) => new Map(Array.from(blobs, (blob) => [blob.link, blob]));
export const objectReading = (blob: Blob, ...blobs: Blob[]) => new TaggedObject(blob, byLink(blobs));
export const sortedLinksOf = (blobs: Iterable<Blob>) => Array.from(blobs, (blob) => blob.link).sort();
export const readClosureBlobs = async (object: TaggedObject) => [...(await Closure.readFrom(object)).blobs.values()];
export const readFromClosureOf = async (object: TaggedObject) =>
  objectReading(new Blob(object.bytes), ...(await readClosureBlobs(object)));
