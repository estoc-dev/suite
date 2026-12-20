import { type Blob, DataObject, type Link, SchemaObject, TaggedObject, type ValueMap } from "@estoc/object";
import { type CurveScheme, ed25519, eip191, solanaOffchain } from "../src/index.ts";

export const schemes: readonly CurveScheme[] = [ed25519, eip191, solanaOffchain];
export const byLink = (blobs: readonly Blob[]) => new Map(blobs.map((blob) => [blob.link, blob]));
export const sortedLinksOf = (blobs: Iterable<Blob>) => Array.from(blobs, (blob) => blob.link).sort();

interface LinkWithBlobs {
  readonly link: Link<unknown>;
  readonly blobs: readonly Blob[];
}

export function blobOf({ link, blobs }: LinkWithBlobs): Blob {
  const found = blobs.find((blob) => blob.link === link);
  if (found === undefined) throw new Error(`the blobs of ${link} do not hold it`);
  return found;
}

export function dataOf({ link, blobs }: LinkWithBlobs): ValueMap {
  const object = new TaggedObject(blobOf({ link, blobs }));
  const schema = new SchemaObject(new TaggedObject(blobOf({ link: object.descriptor, blobs })));
  return new DataObject(object, schema).data;
}

export const descriptorOf = (read: LinkWithBlobs): Link<unknown> => new TaggedObject(blobOf(read)).descriptor;
