import { type Blob, type Link, SchemaObject, TaggedObject, taggedObjectOf, type ValueMap } from "@estoc/object";
import { type CurveScheme, ed25519, eip191, solanaOffchain } from "../src/index.ts";

export const schemes: readonly CurveScheme[] = [ed25519, eip191, solanaOffchain];
export const byLink = (blobs: readonly Blob<unknown>[]) => new Map(blobs.map((blob) => [blob.link, blob]));

interface LinkWithBlobs {
  readonly link: Link<unknown>;
  readonly blobs: readonly Blob<unknown>[];
}

export function blobOf({ link, blobs }: LinkWithBlobs): Blob<never> {
  const found = blobs.find((blob) => blob.link === link);
  if (found === undefined) throw new Error(`the blobs of ${link} do not hold it`);
  return found as Blob<never>;
}

export function dataOf({ link, blobs }: LinkWithBlobs): ValueMap {
  const object = new TaggedObject(blobOf({ link, blobs }));
  return new SchemaObject(new TaggedObject(blobOf({ link: object.descriptor, blobs }))).dataOf(object);
}

export const descriptorOf = (read: LinkWithBlobs): Link<unknown> => new TaggedObject(blobOf(read)).descriptor;

export function closure(link: Link<unknown>, blobs: ReadonlyMap<Link<unknown>, Blob<unknown>>): Set<Link<unknown>> {
  const reached = new Set([link]);
  for (const next of reached) {
    const blob = blobs.get(next);
    if (blob === undefined) continue;
    // why: as in the closure a store gathers, a blob that is not an object links to nothing.
    const object = taggedObjectOf(blob);
    if (object === undefined) continue;
    for (const linked of object.links) reached.add(linked);
  }
  return reached;
}
