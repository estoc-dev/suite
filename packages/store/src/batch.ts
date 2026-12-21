import { AbsentBlob, type Blob, blobAt, type Link, type Reader, schemaRoot, TaggedObject } from "@estoc/object";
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

type HeldLinks = (link: Link<unknown>) => boolean | Promise<boolean>;

/**
 * why: a link that is held is not read of the object that links to it, since what holds a link holds the
 * closure of the object there.
 */
async function readUnheldBlobsOf(root: TaggedObject, isHeld: HeldLinks): Promise<Blob[]> {
  const reachedBlobs = new Map<Link<unknown>, Blob>();
  const pendingObjects: TaggedObject[] = [];
  const reach = (blob: Blob): void => {
    if (isRecord(blob)) throw new RefusedBatch(`${blob.link} is a Record, which a batch does not give`);
    reachedBlobs.set(blob.link, blob);
    if (blob instanceof TaggedObject) pendingObjects.push(blob);
  };
  if (!(await isHeld(root.link))) reach(root);
  for (let object = pendingObjects.pop(); object !== undefined; object = pendingObjects.pop())
    for (const link of object.links)
      if (!(reachedBlobs.has(link) || (await isHeld(link)))) reach(await readLinkedBlob(object, link));
  return [...reachedBlobs.values()];
}

/**
 * - why: each root reads what is unheld of its own closure, and nothing of what another root reads, so the
 *   roots are taken or refused whatever their order.
 * - why: each link is asked of `isHeld` once, so the roots are all read against one answer for it.
 */
export async function readUnheldBlobs(roots: Iterable<TaggedObject>, isHeld: HeldLinks): Promise<Blob[]> {
  const answers = new Map<Link<unknown>, boolean | Promise<boolean>>();
  const isHeldAsFirstAnswered: HeldLinks = (link) => {
    const answer = answers.get(link) ?? isHeld(link);
    answers.set(link, answer);
    return answer;
  };
  const unheldBlobs = new Map<Link<unknown>, Blob>();
  for (const root of roots)
    for (const blob of await readUnheldBlobsOf(root, isHeldAsFirstAnswered)) unheldBlobs.set(blob.link, blob);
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
