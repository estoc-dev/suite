import type { DataObject, DataOf, SchemaObject } from "@estoc/object";
import { array, boolean, bytes, integer, link, optional, schema, set, string } from "@estoc/schema";

/**
 * - why: a blob is asked for by its digest and not by a link, as the parameters would then link to the blob,
 *   and what asks for it does not hold it.
 * - why: the answer leaves out a digest that the store holds no blob for and does not fail the call, as a
 *   scope gives no blob for such a link while it gives the blobs of the others asked for with it.
 */
export const blobsCall = {
  parameters: schema("Blobs Parameters", { digests: set(bytes()) }),
  result: schema("Blobs Result", { blobs: set(bytes()) }),
};

export const bundleFileCall = {
  parameters: schema("Bundle File Parameters", { root: link() }),
  result: schema("Bundle File Result", { file: bytes() }),
};

export const orderingFieldSchema = schema("Ordering Field", { field: string(), isDescending: boolean() });

export type OrderingFieldData = DataOf<typeof orderingFieldSchema>;

export const listSchema = schema("List", {
  name: string(),
  rows: link<SchemaObject>(),
  order: array(link<DataObject<typeof orderingFieldSchema>>()),
});

export const listsCall = {
  parameters: schema("Lists Parameters", {}),
  result: schema("Lists Result", { lists: array(link<DataObject<typeof listSchema>>()) }),
};

export const snapshotCall = {
  parameters: schema("Snapshot Parameters", {}),
  result: schema("Snapshot Result", { revision: integer() }),
};

export const pageCall = {
  parameters: schema("Page Parameters", {
    revision: integer(),
    list: string(),
    start: integer(),
    limit: optional(integer()),
  }),
  result: schema("Page Result", {
    start: integer(),
    rowCount: integer(),
    rows: array(link<DataObject>()),
  }),
};

export const linkPageSchema = schema("Link Page", {
  start: integer(),
  linkCount: integer(),
  links: array(link()),
});

export type LinkPageData = DataOf<typeof linkPageSchema>;

export const objectsCall = {
  parameters: schema("Objects Parameters", {
    revision: integer(),
    schema: link<SchemaObject>(),
    start: integer(),
    limit: integer(),
  }),
  result: linkPageSchema,
};

export const schemasCall = {
  parameters: schema("Schemas Parameters", { revision: integer(), start: integer(), limit: integer() }),
  result: linkPageSchema,
};

export const sourcesCall = {
  parameters: schema("Sources Parameters", {
    revision: integer(),
    target: link(),
    start: integer(),
    limit: integer(),
  }),
  result: linkPageSchema,
};

export const actionTargetSchema = schema("Action Target", { field: string(), schema: link<SchemaObject>() });

export const actionSchema = schema("Action", {
  request: link<SchemaObject>(),
  result: link<SchemaObject>(),
  targets: set(link<DataObject<typeof actionTargetSchema>>()),
});

export const actionsCall = {
  parameters: schema("Actions Parameters", {}),
  result: schema("Actions Result", { actions: array(link<DataObject<typeof actionSchema>>()) }),
};

export const performCall = {
  parameters: schema("Perform Parameters", { request: link<DataObject>() }),
  result: schema("Perform Result", { result: link<DataObject>(), commits: array(link()) }),
};

export const growthCall = {
  parameters: schema("Growth Parameters", { revision: integer() }),
  result: schema("Growth Result", {}),
};
