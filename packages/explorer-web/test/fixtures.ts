import type { LinkPage, ListDescription, OrderingFieldData } from "@estoc/app";
import {
  AbsentBlob,
  type Blob,
  DataObject,
  encodeObject,
  type Link,
  type Reader,
  readBlob,
  readObject,
  type SchemaObject,
  schemaRoot,
  TaggedObject,
  taggedObjectOf,
  type ValueMap,
} from "@estoc/object";
import { integer, link, optional, schema, string } from "@estoc/schema";
import type { ActionSource } from "../src/action-page.ts";
import type { LinkSource } from "../src/link-page.ts";
import type { Source } from "../src/list-page.ts";

export const entrySchema = schema("Entry", { name: string(), count: integer(), to: optional(link()) });

export const entriesOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ name: `entry ${index}`, count: index }));

export function readerOf(...blobs: readonly Blob[]): Reader {
  return new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));
}

/** why: a blob that is an object reads its closure of the reader, as one that a client reads of the store does. */
export async function readStoreBlob(reader: Reader, link: Link<unknown>): Promise<Blob> {
  const blob = await readBlob(reader, link);
  const object = taggedObjectOf(blob);
  return object === undefined ? blob : new TaggedObject(object, reader);
}

type BlobSource = Pick<LinkSource, "readBlob" | "readObject">;

const blobSourceOf = (reader: Reader): BlobSource => ({
  readBlob: (link) => readStoreBlob(reader, link),
  readObject: (link) => readObject(reader, link),
});

export interface GivenList {
  readonly description: ListDescription;
  readonly rows: ValueMap[];
}

export const ascendingBy = (...fields: readonly string[]): OrderingFieldData[] =>
  fields.map((field) => ({ field, isDescending: false }));

export function listOf(
  name: string,
  rows: ValueMap[],
  order: readonly OrderingFieldData[] = [],
  rowSchema: SchemaObject = entrySchema,
): GivenList {
  return { description: { name, rowSchema, order }, rows };
}

function pageIn<T>(items: readonly T[], start: number, limit = items.length): { start: number; items: T[] } {
  const first = start < 0 ? Math.max(items.length + start, 0) : Math.min(start, items.length);
  return { start: first, items: items.slice(first, first + Math.max(limit, 0)) };
}

/**
 * - why: each row stands for what one revision added, so a page at a revision is of the first so many rows.
 * - why: the source holds no blob, as a store need not hold the schema that the rows of a list are written to.
 */
export function sourceOf(...lists: readonly GivenList[]): Source & ActionSource & LinkSource {
  const noLinks = async () => ({ start: 0, linkCount: 0, revision: 0, links: [] });
  return {
    ...blobSourceOf(readerOf()),
    lists: async () => lists.map(({ description }) => description),
    async page(name, start, limit, revision) {
      const list = lists.find(({ description }) => description.name === name);
      if (list === undefined) throw new Error(`there is no list named ${name}`);
      const rows = list.rows.slice(0, revision);
      const page = pageIn(rows, start, limit);
      return {
        start: page.start,
        rowCount: rows.length,
        revision: rows.length,
        rows: page.items.map((row) => {
          const { rowSchema } = list.description;
          return encodeObject(rowSchema, rowSchema.validate(row));
        }),
      };
    },
    objectsOf: noLinks,
    sourcesOf: noLinks,
    schemas: noLinks,
    actions: async () => [],
    performEncoded: async () => {
      throw new Error("the source performs no action");
    },
  };
}

export type ObjectPair = readonly [kind: Link<unknown>, object: Link<unknown>];
type LinkPair = readonly [target: Link<unknown>, source: Link<unknown>];

/** why: each pair stands for what one revision added, so a page at a revision is of the first so many pairs. */
export function sourceWithLinks<S extends BlobSource>(
  source: S,
  { objects = [], links = [] }: { readonly objects?: readonly ObjectPair[]; readonly links?: readonly LinkPair[] },
): S & LinkSource {
  const pageUnder = (
    pairs: readonly (ObjectPair | LinkPair)[],
    first: Link<unknown>,
    start: number,
    limit: number,
    revision: number | undefined,
  ): LinkPage => {
    const pairsAtRevision = pairs.slice(0, revision);
    const matchingLinks = pairsAtRevision.flatMap(([link, second]) => (link === first ? [second] : []));
    const page = pageIn(matchingLinks, start, limit);
    return {
      start: page.start,
      linkCount: matchingLinks.length,
      revision: pairsAtRevision.length,
      links: page.items,
    };
  };
  return {
    ...source,
    objectsOf: async (schema, start, limit, revision) => pageUnder(objects, schema.link, start, limit, revision),
    sourcesOf: async (target, start, limit, revision) => pageUnder(links, target.link, start, limit, revision),
    schemas: async (start, limit, revision) => pageUnder(objects, schemaRoot.link, start, limit, revision),
  };
}

async function blobIfHeld(source: BlobSource, link: Link<unknown>): Promise<Blob | undefined> {
  try {
    return await source.readBlob(link);
  } catch (error) {
    if (error instanceof AbsentBlob) return undefined;
    throw error;
  }
}

export function sourceHolding<S extends BlobSource>(source: S, ...blobs: readonly Blob[]): S {
  const held = readerOf(...blobs);
  return { ...source, ...blobSourceOf({ get: async (link) => (await held.get(link)) ?? blobIfHeld(source, link) }) };
}

export interface GivenAction {
  readonly requestSchema: SchemaObject;
  readonly resultSchema: SchemaObject;
  readonly targetSchemas?: { readonly [field: string]: SchemaObject };
  perform(request: ValueMap): Promise<{ result: ValueMap; commits: Link<unknown>[] }>;
}

/** why: a result reads its schema of the reply and the rest of the source, as one that a client is given does. */
export function sourceWithActions<S extends Pick<ActionSource, "objectsOf"> & BlobSource>(
  source: S,
  ...actions: readonly GivenAction[]
): S & ActionSource {
  return {
    ...source,
    actions: async () =>
      actions.map(({ requestSchema, resultSchema, targetSchemas = {} }) => ({
        requestSchema,
        resultSchema,
        targets: Object.entries(targetSchemas).map(([field, schema]) => ({ field, schema })),
      })),
    async performEncoded(request) {
      const action = actions.find(({ requestSchema }) => requestSchema.link === request.type);
      if (action === undefined) throw new Error("no action takes that request");
      const { result, commits } = await action.perform(new DataObject(request, action.requestSchema).data);
      const resultSchemaBlobs = readerOf(...action.resultSchema.blobs);
      const replyBlobs: Reader = {
        get: async (link) => (await resultSchemaBlobs.get(link)) ?? blobIfHeld(source, link),
      };
      const encodedResult = encodeObject(action.resultSchema, action.resultSchema.validate(result));
      return { result: new TaggedObject(encodedResult, replyBlobs), commits };
    },
  };
}
