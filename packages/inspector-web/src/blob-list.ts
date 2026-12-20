import { type BlobInspection, inspectBlob } from "@estoc/inspector";
import type { Blob, Closure, TaggedObject } from "@estoc/object";

export interface ListedBlob {
  readonly blob: Blob;
  readonly inspection: BlobInspection;
  readonly isRoot: boolean;
}

export async function listBlobs(closure: Closure<TaggedObject>): Promise<readonly ListedBlob[]> {
  return Promise.all(
    Array.from(closure.blobs.values(), async (blob) => ({
      blob,
      inspection: await inspectBlob(blob, closure),
      isRoot: blob.link === closure.root.link,
    })),
  );
}
