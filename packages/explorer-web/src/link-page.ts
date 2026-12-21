import type { Client } from "@estoc/app";
import { type Link, SchemaObject, TaggedObject } from "@estoc/object";
import { pageSize } from "./list-page.ts";
import type { LinkSet } from "./place.ts";

export type LinkSource = Pick<Client, "readBlob" | "objectsOf" | "sourcesOf" | "schemas">;

export const shownLinkLimit = 10;

export interface LinkSetPage {
  readonly links: readonly Link<unknown>[];
  readonly start: number;
  readonly linkCount: number;
  readonly revision: number;
  readonly previous?: number;
  readonly next?: number;
}

export async function readLinkSetPage(
  source: LinkSource,
  set: LinkSet,
  from: number | undefined,
  revision?: number,
): Promise<LinkSetPage> {
  const page = await ("objectsOf" in set
    ? source.objectsOf(
        new SchemaObject(new TaggedObject(await source.readBlob(set.objectsOf))),
        from ?? 0,
        pageSize,
        revision,
      )
    : "sourcesOf" in set
      ? source.sourcesOf(await source.readBlob(set.sourcesOf), from ?? 0, pageSize, revision)
      : source.schemas(from ?? 0, pageSize, revision));
  const { links, start, linkCount } = page;
  const end = start + links.length;
  return {
    links,
    start,
    linkCount,
    revision: page.revision,
    ...(start > 0 && { previous: Math.max(start - pageSize, 0) }),
    ...(end < linkCount && { next: end }),
  };
}
