import type { Bundle } from "@estoc/bundle";
import { inspectLink, type LinkInspection } from "@estoc/inspector";
import type { Blob } from "@estoc/object";
import { readReachedBlobs } from "./reached-blobs.ts";

export interface ListedBlob {
  readonly blob: Blob;
  readonly inspection: LinkInspection;
  readonly isRoot: boolean;
  /**
   * must: a blob that is not reached may still be in the closure of the root, as a bundle can leave out
   * a blob of that closure, and what the blob left out links to is not known; show it as not reached.
   */
  readonly isReachedFromRoot: boolean;
}

export async function blobListOf(bundle: Bundle): Promise<readonly ListedBlob[]> {
  const reached = await readReachedBlobs(bundle, bundle.link);
  return Promise.all(
    Array.from(bundle.blobs(), async (blob) => ({
      blob,
      inspection: await inspectLink(blob.link, bundle),
      isRoot: blob.link === bundle.link,
      isReachedFromRoot: reached.has(blob.link),
    })),
  );
}
