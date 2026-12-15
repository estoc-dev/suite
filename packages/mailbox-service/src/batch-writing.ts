import type { Blob, Link } from "@estoc/object";
import { type Batch, joinedBatch } from "@estoc/store";
import { type Reading, writtenObjectsOf } from "@estoc/task";

export function batchWriting(
  written: { readonly link: Link<unknown>; readonly blobs: readonly Blob<unknown>[] },
  { at }: Reading,
  blobs: readonly Blob<unknown>[],
): Batch {
  return joinedBatch(
    { roots: [written.link], blobs: [...written.blobs, ...blobs] },
    writtenObjectsOf([written.link], at),
  );
}
