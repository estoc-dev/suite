import type { LinkPage, ListDescription, OrderingFieldData } from "@estoc/app";
import {
  Blob,
  DataObject,
  encodeObject,
  type Link,
  LinkValue,
  type Reader,
  type SchemaObject,
  schemaRoot,
  TaggedObject,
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

export interface GivenList {
  readonly description: ListDescription;
  readonly rowSchema: SchemaObject;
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
  return { description: { name, rows: new LinkValue(rowSchema.link), order }, rowSchema, rows };
}

function pageIn<T>(items: readonly T[], start: number, limit = items.length): { start: number; items: T[] } {
  const first = start < 0 ? Math.max(items.length + start, 0) : Math.min(start, items.length);
  return { start: first, items: items.slice(first, first + Math.max(limit, 0)) };
}

/** why: each row stands for what one revision added, so a page at a revision is of the first so many rows. */
export function sourceOf(...lists: readonly GivenList[]): Source & ActionSource & LinkSource {
  const blobs = readerOf(...lists.flatMap(({ rowSchema }) => rowSchema.blobs));
  const noLinks = async () => ({ start: 0, linkCount: 0, revision: 0, links: [] });
  return {
    get: async (link) => blobs.get(link),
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
        rows: page.items.map((row) => new Blob(encodeObject(list.rowSchema, list.rowSchema.validate(row)).bytes)),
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
export function sourceWithLinks<S extends object>(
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
    objectsOf: async (schema, start, limit, revision) => pageUnder(objects, schema, start, limit, revision),
    sourcesOf: async (target, start, limit, revision) => pageUnder(links, target, start, limit, revision),
    schemas: async (start, limit, revision) => pageUnder(objects, schemaRoot.link, start, limit, revision),
  };
}

export function sourceHolding<S extends Reader>(source: S, ...blobs: readonly Blob[]): S {
  const held = readerOf(...blobs);
  return { ...source, get: async (link) => (await held.get(link)) ?? source.get(link) };
}

export interface GivenAction {
  readonly requestSchema: SchemaObject;
  readonly resultSchema: SchemaObject;
  readonly targetSchemas?: { readonly [field: string]: SchemaObject };
  perform(request: ValueMap): Promise<{ result: ValueMap; commits: Link<unknown>[] }>;
}

export function sourceWithActions<S extends Pick<ActionSource, "get" | "objectsOf">>(
  source: S,
  ...actions: readonly GivenAction[]
): S & ActionSource {
  const held = sourceHolding(
    source,
    ...actions.flatMap(({ requestSchema, resultSchema, targetSchemas = {} }) =>
      [requestSchema, resultSchema, ...Object.values(targetSchemas)].flatMap(({ blobs }) => blobs),
    ),
  );
  return {
    ...held,
    actions: async () =>
      actions.map(({ requestSchema, resultSchema, targetSchemas = {} }) => ({
        request: new LinkValue(requestSchema.link),
        result: new LinkValue(resultSchema.link),
        targets: Object.entries(targetSchemas).map(([field, { link }]) => ({ field, schema: new LinkValue(link) })),
      })),
    async performEncoded(request) {
      const requestObject = new TaggedObject(request);
      const action = actions.find(({ requestSchema }) => requestSchema.link === requestObject.descriptor);
      if (action === undefined) throw new Error("no action takes that request");
      const { result, commits } = await action.perform(new DataObject(requestObject, action.requestSchema).data);
      return {
        result: new Blob(encodeObject(action.resultSchema, action.resultSchema.validate(result)).bytes),
        commits,
      };
    },
  };
}
