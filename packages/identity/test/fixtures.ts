import { type Bytes, type Link, type ObjectValue, objectFormat, objectValueOf, type ValueMap } from "@estoc/object";
import { type CurveScheme, ed25519, eip191, solanaOffchain } from "../src/index.ts";

export const schemes: readonly CurveScheme[] = [ed25519, eip191, solanaOffchain];
export const byLink = (blobs: readonly Bytes<unknown>[]) => new Map(blobs.map((blob) => [blob.link, blob]));

interface LinkWithBlobs {
  readonly link: Link<unknown>;
  readonly blobs: readonly Bytes<unknown>[];
}

export function blobOf({ link, blobs }: LinkWithBlobs): Bytes<never> {
  const found = blobs.find((blob) => blob.link === link);
  if (found === undefined) throw new Error(`the blobs of ${link} do not hold it`);
  return found as Bytes<never>;
}

export const dataOf = (read: LinkWithBlobs): ValueMap => objectValueOf(blobOf(read)).data;

export function schemaLinkOf(read: LinkWithBlobs): Link<unknown> {
  const { schema } = objectValueOf(blobOf(read));
  return typeof schema === "string" ? schema : read.link;
}

export function closure(link: Link<unknown>, blobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>): Set<Link<unknown>> {
  const reached = new Set([link]);
  for (const next of reached) {
    const blob = blobs.get(next);
    if (blob === undefined) continue;
    // why: as in the closure a store gathers, a blob that is not an object links to nothing.
    let value: ObjectValue;
    try {
      value = objectValueOf(blob);
    } catch {
      continue;
    }
    for (const linked of objectFormat.links(value)) reached.add(linked);
  }
  return reached;
}
