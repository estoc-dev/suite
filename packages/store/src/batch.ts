import {
  type Bytes,
  blobAt,
  blobsOf,
  type EncodedObject,
  type Link,
  type ObjectValue,
  objectFormat,
  objectValueOf,
  type Reader,
} from "@estoc/object";
import type { BlobsBackend } from "./blobs-backend.ts";
import { isRecord, type RecordObject, recordOf } from "./record.ts";

export interface Batch {
  readonly roots?: Iterable<Link<unknown>>;
  readonly statements?: Iterable<Link<unknown>>;
  readonly blobs: Iterable<Bytes<unknown>>;
}

export function joinedBatch(...batches: readonly Batch[]): Batch {
  return {
    roots: batches.flatMap(({ roots = [] }) => [...roots]),
    statements: batches.flatMap(({ statements = [] }) => [...statements]),
    blobs: batches.flatMap(({ blobs }) => [...blobs]),
  };
}

export class RefusedBatch extends Error {
  override readonly name = "RefusedBatch";
}

export function hashedBlobs(blobs: Iterable<Bytes<unknown>>): Map<Link<unknown>, Bytes<unknown>> {
  const batchBlobs = new Map<Link<unknown>, Bytes<unknown>>();
  for (const blob of blobs) {
    const { link } = blob;
    if (isRecord(blob)) throw new RefusedBatch(`${link} is a Record, which a batch does not give`);
    batchBlobs.set(link, blob);
  }
  return batchBlobs;
}

export interface HashedBatch {
  readonly blobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>;
  readonly records: readonly Link<unknown>[];
}

export function recordsOf(
  statements: Iterable<Link<unknown>>,
  givenBlobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>,
): RecordObject[] {
  const records: RecordObject[] = [];
  for (const statement of statements) {
    const blob = givenBlobs.get(statement);
    if (blob === undefined) {
      throw new RefusedBatch(`${statement} is recorded but is not among the blobs of the batch`);
    }
    try {
      objectValueOf(blob);
    } catch (cause) {
      throw new RefusedBatch(`${statement} is recorded but is not an object`, { cause });
    }
    records.push(recordOf(statement as Link<EncodedObject>));
  }
  return records;
}

export function hashedBatchWith(
  records: readonly RecordObject[],
  givenBlobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>,
): HashedBatch {
  const blobs = new Map(givenBlobs);
  for (const record of records) for (const blob of blobsOf(record)) blobs.set(blob.link, blob);
  return { blobs, records: records.map(({ link }) => link) };
}

export function linksIn(blob: Bytes<unknown>): Iterable<Link<unknown>> {
  let object: ObjectValue;
  try {
    object = objectValueOf(blob);
  } catch {
    return [];
  }
  return objectFormat.links(object);
}

export async function closureIn(
  reader: Reader,
  link: Link<unknown>,
  holder = "the store",
): Promise<Map<Link<unknown>, Bytes<unknown>>> {
  const closureBlobs = new Map<Link<unknown>, Bytes<unknown>>();
  const seenLinks = new Set([link]);
  const pendingLinks = [link];
  for (let next = pendingLinks.pop(); next !== undefined; next = pendingLinks.pop()) {
    const blob = await blobAt(reader, next);
    if (blob === undefined) throw new Error(`${holder} does not hold ${next}`);
    closureBlobs.set(next, blob);
    for (const targetLink of linksIn(blob)) {
      if (seenLinks.has(targetLink)) continue;
      seenLinks.add(targetLink);
      pendingLinks.push(targetLink);
    }
  }
  return closureBlobs;
}

/**
 * why: `backend` holds the closure of each blob it holds, so a blob that `blobs` leaves out is only
 * asked for there and what it links to is not followed.
 */
export async function leavesFirst(
  roots: Iterable<Link<unknown>>,
  blobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>,
  backend: Pick<BlobsBackend, "has">,
): Promise<Map<Link<unknown>, Bytes<unknown>>> {
  const orderedBlobs = new Map<Link<unknown>, Bytes<unknown>>();
  const heldLinks = new Set<Link<unknown>>();
  const frame = (blob: Bytes<unknown>) => ({ blob, links: linksIn(blob)[Symbol.iterator]() });
  for (const root of roots) {
    if (orderedBlobs.has(root)) continue;
    const rootBlob = blobs.get(root);
    if (rootBlob === undefined) {
      if (await backend.has(root)) continue;
      throw new RefusedBatch(`neither the batch nor the store holds ${root}, which the batch is to keep`);
    }
    // why: a link is a hash of its blob, so no blob on the path is in the closure of one after it.
    const path = [frame(rootBlob)];
    for (let top = path.at(-1); top !== undefined; top = path.at(-1)) {
      const next = top.links.next();
      if (next.done) {
        orderedBlobs.set(top.blob.link, top.blob);
        path.pop();
        continue;
      }
      const targetLink = next.value;
      if (orderedBlobs.has(targetLink) || heldLinks.has(targetLink)) continue;
      const batchBlob = blobs.get(targetLink);
      if (batchBlob !== undefined) {
        path.push(frame(batchBlob));
        continue;
      }
      if (!(await backend.has(targetLink))) {
        throw new RefusedBatch(`${top.blob.link} links to ${targetLink}, which neither the batch nor the store holds`);
      }
      heldLinks.add(targetLink);
    }
  }
  return orderedBlobs;
}
