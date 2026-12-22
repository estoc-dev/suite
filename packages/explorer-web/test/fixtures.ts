import type { LinkPage, ListDescription, OrderingFieldData, PagedSnapshot } from "@estoc/app";
import {
  AbsentBlob,
  type Blob,
  DataObject,
  encodeObject,
  type Link,
  type Reader,
  readBlob,
  type SchemaObject,
  schemaRoot,
  TaggedObject,
  tryDecodeObject,
  type ValueMap,
} from "@estoc/object";
import { integer, link, optional, schema, string } from "@estoc/schema";
import type { ExplorerSource } from "../src/app.tsx";
import type { PlaceSource } from "../src/place-reading.ts";

export const entrySchema = schema("Entry", { name: string(), count: integer(), to: optional(link()) });

export const entriesOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ name: `entry ${index}`, count: index }));

export function readerOf(...blobs: readonly Blob[]): Reader {
  return new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));
}

/** why: a blob that is an object reads its closure of the reader, as one that a client reads of the store does. */
export async function readStoreBlob(reader: Reader, link: Link<unknown>): Promise<Blob> {
  const blob = await readBlob(reader, link);
  const object = tryDecodeObject(blob);
  return object === undefined ? blob : new TaggedObject(object, reader);
}

type BlobSource = Pick<PlaceSource, "readBlob">;

type SnapshotSource = Pick<PlaceSource, "snapshot" | "snapshotAt">;

const blobSourceOf = (reader: Reader): BlobSource => ({ readBlob: (link) => readStoreBlob(reader, link) });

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
 * - why: each row stands for what one revision added, so a snapshot holds as many of the first rows of a list as its
 *   revision.
 * - why: the source holds no blob, as a store need not hold the schema that the rows of a list are written to.
 */
export function sourceOf(...lists: readonly GivenList[]): ExplorerSource {
  const noLinks = async () => ({ start: 0, linkCount: 0, links: [] });
  const snapshotAt = (revision: number): PagedSnapshot => ({
    revision,
    async page(name, start, limit) {
      const list = lists.find(({ description }) => description.name === name);
      if (list === undefined) throw new Error(`there is no list named ${name}`);
      const rows = list.rows.slice(0, revision);
      const page = pageIn(rows, start, limit);
      return {
        start: page.start,
        rowCount: rows.length,
        rows: page.items.map((row) => {
          const { rowSchema } = list.description;
          return encodeObject(rowSchema, rowSchema.validate(row));
        }),
      };
    },
    pageOf: async () => {
      throw new Error("the source reads a list by its name alone");
    },
    objectsOf: noLinks,
    sourcesOf: noLinks,
    schemas: noLinks,
  });
  return {
    ...blobSourceOf(readerOf()),
    lists: async () => lists.map(({ description }) => description),
    snapshot: async () => snapshotAt(Math.max(0, ...lists.map(({ rows }) => rows.length))),
    snapshotAt,
    actions: async () => [],
    performEncoded: async () => {
      throw new Error("the source performs no action");
    },
  };
}

export const sourceWithSnapshots = <S extends SnapshotSource>(
  source: S,
  snapshotOver: (snapshot: PagedSnapshot) => PagedSnapshot,
): S => ({
  ...source,
  snapshot: async () => snapshotOver(await source.snapshot()),
  snapshotAt: (revision) => snapshotOver(source.snapshotAt(revision)),
});

export type ObjectPair = readonly [kind: Link<unknown>, object: Link<unknown>];
type LinkPair = readonly [target: Link<unknown>, source: Link<unknown>];

/** why: each pair stands for what one revision added, so a snapshot holds as many of the first pairs as its revision. */
export function sourceWithLinks<S extends SnapshotSource>(
  source: S,
  { objects = [], links = [] }: { readonly objects?: readonly ObjectPair[]; readonly links?: readonly LinkPair[] },
): S {
  const pageUnder = (
    pairs: readonly (ObjectPair | LinkPair)[],
    first: Link<unknown>,
    start: number,
    limit: number,
  ): LinkPage => {
    const matchingLinks = pairs.flatMap(([link, second]) => (link === first ? [second] : []));
    const page = pageIn(matchingLinks, start, limit);
    return { start: page.start, linkCount: matchingLinks.length, links: page.items };
  };
  const snapshotAt = (revision: number): PagedSnapshot => {
    const heldObjects = objects.slice(0, revision);
    const heldLinks = links.slice(0, revision);
    return {
      ...source.snapshotAt(revision),
      objectsOf: async (schema, start, limit) => pageUnder(heldObjects, schema.link, start, limit),
      sourcesOf: async (target, start, limit) => pageUnder(heldLinks, target.link, start, limit),
      schemas: async (start, limit) => pageUnder(heldObjects, schemaRoot.link, start, limit),
    };
  };
  return {
    ...source,
    snapshot: async () => snapshotAt(Math.max((await source.snapshot()).revision, objects.length, links.length)),
    snapshotAt,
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
export function sourceWithActions<S extends BlobSource>(
  source: S,
  ...actions: readonly GivenAction[]
): S & Pick<ExplorerSource, "actions" | "performEncoded"> {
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
      const resultSchemaBlobs = readerOf(action.resultSchema, schemaRoot);
      const replyBlobs: Reader = {
        get: async (link) => (await resultSchemaBlobs.get(link)) ?? blobIfHeld(source, link),
      };
      const encodedResult = encodeObject(action.resultSchema, action.resultSchema.validate(result));
      return { result: new TaggedObject(encodedResult, replyBlobs), commits };
    },
  };
}
