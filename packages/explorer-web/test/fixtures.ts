import type { LinkPage, ListDescription, OrderingFieldData, PagedSnapshot } from "@estoc/app";
import {
  AbsentBlob,
  type Blob,
  DataObject,
  type DataWithTargetsOf,
  DecodedObject,
  digestOf,
  emptyScope,
  encodeObject,
  type Link,
  linkOf,
  ObjectValue,
  objectFormat,
  readBlob,
  type SchemaObject,
  Scope,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { integer, link, optional, schema, string } from "@estoc/schema";
import type { ExplorerSource } from "../src/app.tsx";
import type { PlaceSource } from "../src/place-reading.ts";

export const entrySchema = schema("Entry", { name: string(), count: integer(), to: optional(link()) });

export const entriesOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ name: `entry ${index}`, count: index }));

type BlobSource = Pick<PlaceSource, "readBlob">;

type SnapshotSource = Pick<PlaceSource, "snapshot" | "snapshotNamed">;

/**
 * why: each row and each pair of a source stands for what one commit added, so a snapshot holds as many of the
 * first of them as commits were made by then, and its name tells that count.
 */
export function snapshotNameOf(commitCount: number): Link<unknown> {
  const digest = new Uint8Array(32);
  new DataView(digest.buffer).setUint32(0, commitCount);
  return linkOf(digest);
}

export const snapshotParameterOf = (commitCount: number): string =>
  `snapshot=${encodeURIComponent(snapshotNameOf(commitCount))}`;

function commitCountOf(name: Link<unknown>): number {
  const digest = digestOf(name);
  return new DataView(digest.buffer, digest.byteOffset).getUint32(0);
}

const blobSourceOf = (scope: Scope): BlobSource => ({ readBlob: (link) => readBlob(link, scope) });

export type GivenRow = DataWithTargetsOf<SchemaObject>;

export interface GivenList {
  readonly description: ListDescription;
  readonly rows: GivenRow[];
}

export const ascendingBy = (...fields: readonly string[]): OrderingFieldData[] =>
  fields.map((field) => ({ field, isDescending: false }));

export function listOf(
  name: string,
  rows: GivenRow[],
  order: readonly OrderingFieldData[] = [],
  rowSchema: SchemaObject = entrySchema,
): GivenList {
  return { description: { name, rowSchema, order }, rows };
}

function pageIn<T>(items: readonly T[], start: number, limit = items.length): { start: number; items: T[] } {
  const first = start < 0 ? Math.max(items.length + start, 0) : Math.min(start, items.length);
  return { start: first, items: items.slice(first, first + Math.max(limit, 0)) };
}

/** why: the source holds no blob, as a store need not hold the schema that the rows of a list are written to. */
export function sourceOf(...lists: readonly GivenList[]): ExplorerSource {
  const noLinks = async () => ({ start: 0, linkCount: 0, links: [] });
  const snapshotNamed = (snapshotName: Link<unknown>): PagedSnapshot => ({
    name: snapshotName,
    async page(name, start, limit) {
      const list = lists.find(({ description }) => description.name === name);
      if (list === undefined) throw new Error(`there is no list named ${name}`);
      const rows = list.rows.slice(0, commitCountOf(snapshotName));
      const page = pageIn(rows, start, limit);
      return {
        start: page.start,
        rowCount: rows.length,
        rows: page.items.map((row) => encodeObject(list.description.rowSchema, row)),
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
    ...blobSourceOf(emptyScope),
    lists: async () => lists.map(({ description }) => description),
    snapshot: async () => snapshotNamed(snapshotNameOf(Math.max(0, ...lists.map(({ rows }) => rows.length)))),
    snapshotNamed,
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
  snapshotNamed: (name) => snapshotOver(source.snapshotNamed(name)),
});

export type ObjectPair = readonly [kind: Link<unknown>, object: Link<unknown>];
type LinkPair = readonly [target: Link<unknown>, source: Link<unknown>];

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
  const snapshotNamed = (name: Link<unknown>): PagedSnapshot => {
    const heldObjects = objects.slice(0, commitCountOf(name));
    const heldLinks = links.slice(0, commitCountOf(name));
    return {
      ...source.snapshotNamed(name),
      objectsOf: async (schema, start, limit) => pageUnder(heldObjects, schema.link, start, limit),
      sourcesOf: async (target, start, limit) => pageUnder(heldLinks, target.link, start, limit),
      schemas: async (start, limit) => pageUnder(heldObjects, schemaRoot.link, start, limit),
    };
  };
  return {
    ...source,
    snapshot: async () => {
      const commitCount = Math.max(commitCountOf((await source.snapshot()).name), objects.length, links.length);
      return snapshotNamed(snapshotNameOf(commitCount));
    },
    snapshotNamed,
  };
}

const scopeOfSource = (source: BlobSource): Scope =>
  new Scope(async (link) => {
    try {
      return await source.readBlob(link);
    } catch (error) {
      if (error instanceof AbsentBlob) return undefined;
      throw error;
    }
  });

export async function sourceHolding<S extends BlobSource>(source: S, ...blobs: readonly Blob[]): Promise<S> {
  return { ...source, ...blobSourceOf(await scopeOfSource(source).readExtended(blobs)) };
}

export function sourceHoldingEntries<S extends BlobSource>(source: S, ...entries: readonly Blob[]): Promise<S> {
  return sourceHolding(source, ...entries, entrySchema, schemaRoot);
}

export interface GivenAction {
  readonly requestSchema: SchemaObject;
  readonly resultSchema: SchemaObject;
  readonly targetSchemas?: { readonly [field: string]: SchemaObject };
  perform(request: ValueMap): Promise<{ result: ValueMap; commits: Link<unknown>[] }>;
}

/**
 * - why: a result reads what it links to of the source, as one that a client is given reads what the reply left out,
 *   so a test can hold those reads back.
 * - must: give the source that is to answer the reads of a result, as a result reads of the source given here and not
 *   of what is laid over it afterwards.
 */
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
      const replyBlobs = await scopeOfSource(source).readExtended([action.resultSchema, schemaRoot]);
      const resultValue = new ObjectValue(action.resultSchema.link, action.resultSchema.validate(result));
      return { result: new TaggedObject(new DecodedObject(objectFormat.encode(resultValue)), replyBlobs), commits };
    },
  };
}
