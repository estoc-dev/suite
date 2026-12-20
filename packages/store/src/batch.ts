import {
  type Blob,
  blobAt,
  blobsOf,
  HeldBlobs,
  type Link,
  type Reader,
  TaggedObject,
  taggedObjectOf,
} from "@estoc/object";
import { isRecord, type RecordObject, recordOf } from "./record.ts";

export interface Batch {
  readonly roots?: Iterable<Link<unknown> | TaggedObject>;
  readonly statements?: Iterable<Link<unknown> | TaggedObject>;
  readonly blobs?: Iterable<Blob>;
}

export function joinedBatch(...batches: readonly Batch[]): Batch {
  return {
    roots: batches.flatMap(({ roots = [] }) => [...roots]),
    statements: batches.flatMap(({ statements = [] }) => [...statements]),
    blobs: batches.flatMap(({ blobs = [] }) => [...blobs]),
  };
}

export class RefusedBatch extends Error {
  override readonly name = "RefusedBatch";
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

export function joinedReader(...readers: readonly Reader[]): Reader {
  return {
    async get(link) {
      for (const reader of readers) {
        const blob = await blobAt(reader, link);
        if (blob !== undefined) return blob;
      }
      return undefined;
    },
  };
}

function statementOf(statement: Link<unknown> | TaggedObject, givenBlobs: ReadonlyMap<Link<unknown>, Blob>) {
  if (statement instanceof TaggedObject) return statement;
  const blob = givenBlobs.get(statement);
  if (blob === undefined) {
    throw new RefusedBatch(`${statement} is recorded but is not among the blobs of the batch`);
  }
  try {
    return new TaggedObject(blob);
  } catch (cause) {
    throw new RefusedBatch(`${statement} is recorded but is not an object`, { cause });
  }
}

interface BatchStep {
  readonly source?: Link<unknown>;
  readonly target: Link<unknown>;
}

/**
 * why: what holds a link holds the closure of the object there, so the blob of a link that is held is not read,
 * and what it links to is not followed.
 */
export async function blobsReachedFrom(
  roots: Iterable<Link<unknown>>,
  reader: Reader,
  isHeld: (link: Link<unknown>) => boolean | Promise<boolean>,
): Promise<Blob[]> {
  const reachedBlobs = new Map<Link<unknown>, Blob>();
  const heldLinks = new Set<Link<unknown>>();
  const steps: BatchStep[] = Array.from(roots, (target) => ({ target }));
  for (const { source, target } of steps) {
    if (reachedBlobs.has(target) || heldLinks.has(target)) continue;
    if (await isHeld(target)) {
      heldLinks.add(target);
      continue;
    }
    const blob = await blobAt(reader, target);
    if (blob === undefined) {
      throw new RefusedBatch(
        source === undefined
          ? `neither the batch nor the store holds ${target}, which the batch is to keep`
          : `${source} links to ${target}, which neither the batch nor the store holds`,
      );
    }
    if (isRecord(blob)) throw new RefusedBatch(`${target} is a Record, which a batch does not give`);
    reachedBlobs.set(target, blob);
    for (const linked of taggedObjectOf(blob)?.links ?? []) steps.push({ source: target, target: linked });
  }
  return [...reachedBlobs.values()];
}

/**
 * why: one reader for the whole batch, and not each object asked for what it links to, since a blob reached
 * from one root may link to what only another root, or `blobs`, gives.
 */
export async function blobsKeptBy(
  { roots = [], statements = [], blobs = [] }: Batch,
  isHeld: (link: Link<unknown>) => Promise<boolean>,
): Promise<Blob[]> {
  const givenBlobs = hashedBlobs(blobs);
  const givenStatements = Array.from(statements, (statement) => statementOf(statement, givenBlobs));
  const records: readonly RecordObject[] = givenStatements.map(recordOf);
  const recordLinks = new Set<Link<unknown>>(records.map(({ link }) => link));
  const targets = [...Array.from(roots), ...givenStatements];
  const reachedBlobs = await blobsReachedFrom(
    targets.map((target) => (target instanceof TaggedObject ? target.link : target)),
    joinedReader(givenBlobs, new HeldBlobs(targets.filter((target) => target instanceof TaggedObject))),
    // why: a Record the store encodes is written with the batch, so what links to it reads none from the batch.
    async (link) => recordLinks.has(link) || (await isHeld(link)),
  );
  return [...reachedBlobs, ...records.flatMap((record) => blobsOf(record))];
}
