import type { Client } from "@estoc/app";
import type { Link } from "@estoc/object";
import { pageSize } from "./list-page.ts";
import type { LinkSet } from "./place.ts";

export type LinkSource = Pick<Client, "objectsOf" | "sourcesOf" | "schemas">;

export const shownLinkLimit = 10;

export interface LinkSetPage {
  readonly links: readonly Link<unknown>[];
  readonly start: number;
  readonly linkCount: number;
  readonly blobCount: number;
  readonly previous?: number;
  readonly next?: number;
}

export async function readLinkSetPage(
  source: LinkSource,
  set: LinkSet,
  from: number | undefined,
  blobCount?: number,
): Promise<LinkSetPage> {
  const page = await ("objectsOf" in set
    ? source.objectsOf(set.objectsOf, from ?? 0, pageSize, blobCount)
    : "sourcesOf" in set
      ? source.sourcesOf(set.sourcesOf, from ?? 0, pageSize, blobCount)
      : source.schemas(from ?? 0, pageSize, blobCount));
  const { links, start, linkCount } = page;
  const end = start + links.length;
  return {
    links,
    start,
    linkCount,
    blobCount: page.blobCount,
    ...(start > 0 && { previous: Math.max(start - pageSize, 0) }),
    ...(end < linkCount && { next: end }),
  };
}
