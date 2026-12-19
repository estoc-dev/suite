import { type Blob, blobAt, type Link, type Reader, taggedObjectOf } from "@estoc/object";

export async function readReachedBlobs(reader: Reader, link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Blob>> {
  const reachedBlobs = new Map<Link<unknown>, Blob>();
  const next: Link<unknown>[] = [link];
  for (let target = next.pop(); target !== undefined; target = next.pop()) {
    if (reachedBlobs.has(target)) continue;
    const blob = await blobAt(reader, target);
    if (blob === undefined) continue;
    reachedBlobs.set(target, blob);
    for (const linked of taggedObjectOf(blob)?.links ?? []) next.push(linked);
  }
  return reachedBlobs;
}
