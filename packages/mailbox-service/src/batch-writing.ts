import type { Bytes, Link } from "@estoc/object";
import { type Batch, joinedBatch, type Reading, writtenObjectsOf } from "@estoc/store";

export function batchWriting(
  written: { readonly link: Link<unknown>; readonly blobs: readonly Bytes<unknown>[] },
  { at }: Reading,
  blobs: readonly Bytes<unknown>[] = [],
): Batch {
  return joinedBatch(
    { roots: [written.link], blobs: [...written.blobs, ...blobs] },
    writtenObjectsOf([written.link], at),
  );
}
