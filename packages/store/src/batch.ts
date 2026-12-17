import { type Blob, blobsOf, type Link, TaggedObject, taggedObjectOf } from "@estoc/object";
import type { BlobsBackend } from "./blobs-backend.ts";
import { isRecord, type RecordObject, recordOf } from "./record.ts";

export interface Batch {
  readonly roots?: Iterable<Link<unknown>>;
  readonly statements?: Iterable<Link<unknown>>;
  readonly blobs: Iterable<Blob>;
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

export class OutdatedSnapshot extends Error {
  override readonly name = "OutdatedSnapshot";
}

export function hashedBlobs(blobs: Iterable<Blob>): Map<Link<unknown>, Blob> {
  const batchBlobs = new Map<Link<unknown>, Blob>();
  for (const blob of blobs) {
    const { link } = blob;
    if (isRecord(blob)) throw new RefusedBatch(`${link} is a Record, which a batch does not give`);
    batchBlobs.set(link, blob);
  }
  return batchBlobs;
}

export interface HashedBatch {
  readonly blobs: ReadonlyMap<Link<unknown>, Blob>;
  readonly records: readonly Link<unknown>[];
}

export function recordsOf(
  statements: Iterable<Link<unknown>>,
  givenBlobs: ReadonlyMap<Link<unknown>, Blob>,
): RecordObject[] {
  const records: RecordObject[] = [];
  for (const statement of statements) {
    const blob = givenBlobs.get(statement);
    if (blob === undefined) {
      throw new RefusedBatch(`${statement} is recorded but is not among the blobs of the batch`);
    }
    let object: TaggedObject;
    try {
      object = new TaggedObject(blob);
    } catch (cause) {
      throw new RefusedBatch(`${statement} is recorded but is not an object`, { cause });
    }
    records.push(recordOf(object.link));
  }
  return records;
}

export function hashedBatchWith(
  records: readonly RecordObject[],
  givenBlobs: ReadonlyMap<Link<unknown>, Blob>,
): HashedBatch {
  const blobs = new Map(givenBlobs);
  for (const record of records) for (const blob of blobsOf(record)) blobs.set(blob.link, blob);
  return { blobs, records: records.map(({ link }) => link) };
}

interface BatchStep {
  readonly source?: Link<unknown>;
  readonly target: Link<unknown>;
}

/**
 * why: `backend` holds the closure of each object it holds, so a blob that `blobs` leaves out is only
 * asked for there and what it links to is not followed.
 */
export async function blobsReachedFrom(
  roots: Iterable<Link<unknown>>,
  blobs: ReadonlyMap<Link<unknown>, Blob>,
  backend: Pick<BlobsBackend, "has">,
): Promise<Iterable<Blob>> {
  const reachedBlobs = new Map<Link<unknown>, Blob>();
  const heldLinks = new Set<Link<unknown>>();
  const steps: BatchStep[] = Array.from(roots, (target) => ({ target }));
  for (const { source, target } of steps) {
    if (reachedBlobs.has(target) || heldLinks.has(target)) continue;
    const blob = blobs.get(target);
    if (blob !== undefined) {
      reachedBlobs.set(target, blob);
      for (const linked of taggedObjectOf(blob)?.links ?? []) steps.push({ source: target, target: linked });
    } else if (await backend.has(target)) {
      heldLinks.add(target);
    } else {
      throw new RefusedBatch(
        source === undefined
          ? `neither the batch nor the store holds ${target}, which the batch is to keep`
          : `${source} links to ${target}, which neither the batch nor the store holds`,
      );
    }
  }
  return reachedBlobs.values();
}
