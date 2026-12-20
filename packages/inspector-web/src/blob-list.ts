import { inspectLink, type LinkInspection } from "@estoc/inspector";
import type { Blob, Closure, TaggedObject } from "@estoc/object";

export interface ListedBlob {
  readonly blob: Blob;
  readonly inspection: LinkInspection;
  readonly isRoot: boolean;
}

export async function blobListOf(closure: Closure<TaggedObject>): Promise<readonly ListedBlob[]> {
  return Promise.all(
    Array.from(closure.blobs.values(), async (blob) => ({
      blob,
      inspection: await inspectLink(blob.link, closure),
      isRoot: blob.link === closure.root.link,
    })),
  );
}
