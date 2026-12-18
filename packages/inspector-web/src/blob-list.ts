import type { Bundle } from "@estoc/bundle";
import { inspectedObjectOf, inspectLink, isObjectInspection, type LinkInspection } from "@estoc/inspector";
import type { Blob, Link } from "@estoc/object";
import { renderers } from "./renderers.ts";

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
  const blobs = await Promise.all(
    Array.from(bundle.blobs(), async (blob) => ({
      blob,
      inspection: await inspectLink(blob.link, bundle, renderers.schemas),
    })),
  );
  const inspectionAt = new Map(blobs.map(({ blob, inspection }) => [blob.link, inspection]));
  const reachedLinks = new Set<Link<unknown>>();
  const next: Link<unknown>[] = [bundle.link];
  for (let link = next.pop(); link !== undefined; link = next.pop()) {
    const inspection = inspectionAt.get(link);
    if (inspection === undefined || reachedLinks.has(link)) continue;
    reachedLinks.add(link);
    if (!isObjectInspection(inspection)) continue;
    for (const target of inspectedObjectOf(inspection).links) next.push(target);
  }
  return blobs.map(({ blob, inspection }) => ({
    blob,
    inspection,
    isRoot: blob.link === bundle.link,
    isReachedFromRoot: reachedLinks.has(blob.link),
  }));
}
