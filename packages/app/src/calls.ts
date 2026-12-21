import type { DataObject, DataOf, SchemaObject } from "@estoc/object";
import { array, boolean, bytes, integer, link, optional, schema, set, string } from "@estoc/schema";

/**
 * - why: the blob is asked for by its digest and not by a link, as the parameters would then link to the blob,
 *   and what asks for it does not hold it.
 * - why: a store that holds no blob for the digest answers with no bytes and does not fail the call, as an object
 *   read of the store asks what else it reads from for a blob that the store does not hold.
 */
export const blobCall = {
  parameters: schema("Blob Parameters", { digest: bytes() }),
  result: schema("Blob Result", { bytes: optional(bytes()) }),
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

export const pageCall = {
  parameters: schema("Page Parameters", {
    list: string(),
    start: integer(),
    limit: optional(integer()),
    revision: optional(integer()),
  }),
  result: schema("Page Result", {
    start: integer(),
    rowCount: integer(),
    revision: integer(),
    rows: array(link<DataObject>()),
  }),
};

const linkPageSchema = schema("Link Page", {
  start: integer(),
  linkCount: integer(),
  revision: integer(),
  links: array(link()),
});

export type LinkPageData = DataOf<typeof linkPageSchema>;

export const objectsCall = {
  parameters: schema("Objects Parameters", {
    schema: link<SchemaObject>(),
    start: integer(),
    limit: integer(),
    revision: optional(integer()),
  }),
  result: linkPageSchema,
};

export const schemasCall = {
  parameters: schema("Schemas Parameters", { start: integer(), limit: integer(), revision: optional(integer()) }),
  result: linkPageSchema,
};

export const sourcesCall = {
  parameters: schema("Sources Parameters", {
    target: link(),
    start: integer(),
    limit: integer(),
    revision: optional(integer()),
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
