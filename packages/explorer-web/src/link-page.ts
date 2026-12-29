import type { LinkPage, PagedSnapshot } from "@estoc/app";
import { DecodedObject, type Link, SchemaObject } from "@estoc/object";
import type { BlobSource } from "./blob-source.ts";
import { pageSize } from "./list-page.ts";
import type { LinkSet } from "./place.ts";

export const shownLinkLimit = 10;

export interface LinksOfSnapshot extends LinkPage {
  readonly snapshot: Link<unknown>;
}

export interface LinkSetPage extends LinksOfSnapshot {
  readonly previous?: number;
  readonly next?: number;
}

async function readSchema(source: BlobSource, link: Link<unknown>): Promise<SchemaObject> {
  const blob = await source.readBlob(link);
  if (!(blob instanceof DecodedObject)) throw new Error(`${link} is not a schema, as it is not an object`);
  return new SchemaObject(blob);
}

export async function readLinkSetPage(
  source: BlobSource,
  snapshot: PagedSnapshot,
  set: LinkSet,
  from: number | undefined,
): Promise<LinkSetPage> {
  const page = await ("objectsOf" in set
    ? snapshot.objectsOf(await readSchema(source, set.objectsOf), from ?? 0, pageSize)
    : "sourcesOf" in set
      ? snapshot.sourcesOf(await source.readBlob(set.sourcesOf), from ?? 0, pageSize)
      : snapshot.schemas(from ?? 0, pageSize));
  const { links, start, linkCount } = page;
  const end = start + links.length;
  return {
    links,
    start,
    linkCount,
    snapshot: snapshot.name,
    ...(start > 0 && { previous: Math.max(start - pageSize, 0) }),
    ...(end < linkCount && { next: end }),
  };
}
