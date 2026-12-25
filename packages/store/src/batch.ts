import { AbsentLinkedBlob, type Blob, type Link, readReachedBlobs, schemaRoot, type TaggedObject } from "@estoc/object";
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

type HeldLinks = (link: Link<unknown>) => boolean | Promise<boolean>;

/**
 * why: a link that is held is not read of the object that links to it, since what holds a link holds the
 * closure of the object there.
 */
async function readUnheldBlobsOf(root: TaggedObject, isHeld: HeldLinks): Promise<Blob[]> {
  if (await isHeld(root.link)) return [];
  const unheldBlobs = await readReachedBlobs(root, isHeld).catch((cause: unknown) => {
    if (!(cause instanceof AbsentLinkedBlob)) throw cause;
    throw new RefusedBatch(
      `${cause.linkingObject} links to ${cause.link}, which it does not read and the store does not hold`,
      { cause },
    );
  });
  for (const blob of unheldBlobs)
    if (isRecord(blob)) throw new RefusedBatch(`${blob.link} is a Record, which a batch does not give`);
  return unheldBlobs;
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

export interface Addition {
  readonly roots: Link<unknown>[];
  readonly unheldBlobs: Blob[];
}

export async function readAddition(
  { roots = [], statements = [] }: Batch,
  isHeld: (link: Link<unknown>) => Promise<boolean>,
): Promise<Addition> {
  const givenRoots = Array.from(roots);
  const givenStatements = Array.from(statements);
  const records = givenStatements.map(recordOf);
  const recordBlobs = new Map(records.flatMap(blobsWrittenWith).map((blob) => [blob.link, blob]));
  const reachedBlobs = await readUnheldBlobs(
    [...givenRoots, ...givenStatements],
    // why: a Record of the batch is left out though no store holds it, as the store writes it with the batch
    // and checks the closure of its statement here.
    async (link) => recordBlobs.has(link) || (await isHeld(link)),
  );
  return {
    // why: recording a statement makes a root of its Record alone, so that whether the statement is a root says
    // only whether a batch gave it as one.
    roots: [...givenRoots, ...records].map(({ link }) => link),
    unheldBlobs: [...reachedBlobs, ...recordBlobs.values()],
  };
}
