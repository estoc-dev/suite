import type { Bundle } from "@estoc/bundle";
import { inspectLink, type LinkInspection } from "@estoc/inspector";
import type { Blob } from "@estoc/object";
import { readReachedBlobs } from "./reached-blobs.ts";

export interface ListedBlob {
  readonly blob: Blob;
  readonly inspection: LinkInspection;
  readonly isRoot: boolean;
  /**
   * why: a blob that the bundle leaves out may link to one that it holds, so a blob that is not reached may
   * still be in the closure of the root.
   */
  readonly isReachedFromRoot: boolean;
}

export async function blobListOf(bundle: Bundle): Promise<readonly ListedBlob[]> {
  const reachedBlobs = await readReachedBlobs(bundle, bundle.link);
  return Promise.all(
    Array.from(bundle.blobs(), async (blob) => ({
      blob,
      inspection: await inspectLink(blob.link, bundle),
      isRoot: blob.link === bundle.link,
      isReachedFromRoot: reachedBlobs.has(blob.link),
    })),
  );
}
