import type { Schema } from "@estoc/object";
import { any, array, boolean, bytes, type DataOf, integer, link, optional, schema, string } from "@estoc/schema";

export const blobCall = {
  name: "blob",
  parameters: schema("Blob Parameters", { link: link() }),
  result: schema("Blob Result", { bytes: optional(bytes()) }),
};

export const bundleFileCall = {
  name: "bundleFile",
  parameters: schema("Bundle File Parameters", { root: link() }),
  result: schema("Bundle File Result", { file: bytes() }),
};

export const listsCall = {
  name: "lists",
  parameters: schema("Lists Parameters", {}),
  result: schema("Lists Result", { lists: array(bytes()) }),
};

export const orderingFieldSchema = schema("Ordering Field", { field: string(), isDescending: boolean() });

export type OrderingFieldData = DataOf<typeof orderingFieldSchema>;

/** must: write each item of `order` as an object of Ordering Field, the first field the rows go by first. */
export const listSchema = schema("List", {
  name: string(),
  rows: link<Schema>(),
  order: array(bytes()),
});

export type ListData = DataOf<typeof listSchema>;

export const pageCall = {
  name: "page",
  parameters: schema("Page Parameters", {
    list: string(),
    start: integer(),
    limit: optional(integer()),
    blobCount: optional(integer()),
  }),
  result: schema("Page Result", { start: integer(), rowCount: integer(), blobCount: integer(), rows: array(bytes()) }),
};

export type Page = DataOf<typeof pageCall.result>;

const linkPageSchema = schema("Link Page", {
  start: integer(),
  linkCount: integer(),
  blobCount: integer(),
  links: array(link()),
});

export type LinkPageData = DataOf<typeof linkPageSchema>;

export const objectsCall = {
  name: "objects",
  parameters: schema("Objects Parameters", {
    schema: link<Schema>(),
    start: integer(),
    limit: integer(),
    blobCount: optional(integer()),
  }),
  result: linkPageSchema,
};

export const sourcesCall = {
  name: "sources",
  parameters: schema("Sources Parameters", {
    target: link(),
    start: integer(),
    limit: integer(),
    blobCount: optional(integer()),
  }),
  result: linkPageSchema,
};

export const actionsCall = {
  name: "actions",
  parameters: schema("Actions Parameters", {}),
  result: schema("Actions Result", { actions: array(bytes()) }),
};

/**
 * must: write `targetSchemas` as a map from the name of a field of the request to a link to the schema
 * of the objects that the links of that field are to.
 */
export const actionSchema = schema("Action", {
  request: link<Schema>(),
  result: link<Schema>(),
  targetSchemas: any(),
});

export type ActionData = DataOf<typeof actionSchema>;

export const performCall = {
  name: "perform",
  parameters: schema("Perform Parameters", { request: bytes() }),
  result: schema("Perform Result", { result: bytes(), commits: array(link()) }),
};

export const growthCall = {
  name: "growth",
  parameters: schema("Growth Parameters", { blobCount: integer() }),
  result: schema("Growth Result", {}),
};
