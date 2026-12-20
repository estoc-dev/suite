import { type Blob, Closure, readObject, type TaggedObject } from "@estoc/object";
import { type CurveScheme, ed25519, eip191, solanaOffchain } from "../src/index.ts";

export const schemes: readonly CurveScheme[] = [ed25519, eip191, solanaOffchain];
export const byLink = (blobs: readonly Blob[]) => new Map(blobs.map((blob) => [blob.link, blob]));
export const sortedLinksOf = (blobs: Iterable<Blob>) => Array.from(blobs, (blob) => blob.link).sort();
export const readClosureBlobs = async (object: TaggedObject) => [...(await Closure.readFrom(object)).blobs.values()];
export const readFromClosureOf = async (object: TaggedObject) =>
  readObject(await Closure.readFrom(object), object.link);
