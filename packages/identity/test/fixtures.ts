import { type Blob, Closure, type DecodedObject, emptyScope, TaggedObject } from "@estoc/object";
import { type CurveScheme, ed25519, eip191, solanaOffchain } from "../src/index.ts";

export const schemes: readonly CurveScheme[] = [ed25519, eip191, solanaOffchain];
export const objectReading = async (blob: DecodedObject, ...blobs: Blob[]) =>
  new TaggedObject(blob, await emptyScope.readExtended(blobs));
export const sortedLinksOf = (blobs: Iterable<Blob>) => Array.from(blobs, (blob) => blob.link).sort();
export const readClosureBlobs = async (object: TaggedObject) => [...(await Closure.readFrom(object)).blobs.values()];
export const readFromClosureOf = async (object: TaggedObject) => (await Closure.readFrom(object)).root;
