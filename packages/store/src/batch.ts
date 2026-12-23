import { AbsentBlob, type Blob, type Link, readReachedBlobs, schemaRoot, type TaggedObject } from "@estoc/object";
import { isRecord, type RecordObject, recordOf } from "./record.ts";

export interface Batch {
  readonly roots?: Iterable<TaggedObject>;
  readonly statements?: Iterable<TaggedObject>;
}

export function joinedBatch(...batches: readonly Batch[]): Batch {
  return {
    roots: batches.flatMap(({ roots = [] }) => [...roots]),
    statements: batches.flatMap(({ statements = [] }) => [...statements]),
  };
}

export class RefusedBatch extends Error {
  override readonly name = "RefusedBatch";
}

async function readLinkedBlob(object: TaggedObject, link: Link<unknown>): Promise<Blob> {
  try {
    return await object.readLinkedBlob(link);
  } catch (cause) {
    if (!(cause instanceof AbsentBlob)) throw cause;
    throw new RefusedBatch(`${object.link} links to ${link}, which it does not read and the store does not hold`, {
      cause,
    });
  }
}

function refuseRecord<B extends Blob>(blob: B): B {
  if (isRecord(blob)) throw new RefusedBatch(`${blob.link} is a Record, which a batch does not give`);
  return blob;
}

type HeldLinks = (link: Link<unknown>) => boolean | Promise<boolean>;

/**
 * why: a link that is held is not read of the object that links to it, since what holds a link holds the
 * closure of the object there.
 */
async function readUnheldBlobsOf(root: TaggedObject, isHeld: HeldLinks): Promise<Blob[]> {
  if (await isHeld(root.link)) return [];
  return readReachedBlobs(refuseRecord(root), async (object, link) =>
    (await isHeld(link)) ? undefined : refuseRecord(await readLinkedBlob(object, link)),
  );
}

/**
 * why: the roots share no set of blobs reached, so that each gives what is unheld of its own closure, and a
 * root that cannot is not passed for a blob that another root gives.
 */
export async function readUnheldBlobs(roots: Iterable<TaggedObject>, isHeld: HeldLinks): Promise<Blob[]> {
  const unheldBlobs = new Map<Link<unknown>, Blob>();
  for (const root of roots) for (const blob of await readUnheldBlobsOf(root, isHeld)) unheldBlobs.set(blob.link, blob);
  return [...unheldBlobs.values()];
}

const blobsWrittenWith = (record: RecordObject): Blob[] => [record, record.schema, schemaRoot];

export async function readBlobsToPut(
  { roots = [], statements = [] }: Batch,
  isHeld: (link: Link<unknown>) => Promise<boolean>,
): Promise<Blob[]> {
  const givenStatements = Array.from(statements);
  const recordBlobs = new Map(
    givenStatements.flatMap((statement) => blobsWrittenWith(recordOf(statement))).map((blob) => [blob.link, blob]),
  );
  const reachedBlobs = await readUnheldBlobs(
    [...roots, ...givenStatements],
    // why: the store writes the blobs of the Records with the batch, so none of them is read of the batch.
    async (link) => recordBlobs.has(link) || (await isHeld(link)),
  );
  return [...reachedBlobs, ...recordBlobs.values()];
}
