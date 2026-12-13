import type { SchemaObject, TypedObject } from "@estoc/object";
import { array, boolean, bytes, type DataOf, integer, link, optional, schema, set, string } from "@estoc/schema";

export const blobCall = {
  parameters: schema("Blob Parameters", { link: link() }),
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
  order: array(link<TypedObject<OrderingFieldData>>()),
});

export type ListData = DataOf<typeof listSchema>;

export const listsCall = {
  parameters: schema("Lists Parameters", {}),
  result: schema("Lists Result", { lists: array(link<TypedObject<ListData>>()) }),
};

export const pageCall = {
  parameters: schema("Page Parameters", {
    list: string(),
    start: integer(),
    limit: optional(integer()),
    blobCount: optional(integer()),
  }),
  result: schema("Page Result", {
    start: integer(),
    rowCount: integer(),
    blobCount: integer(),
    rows: array(link<TypedObject>()),
  }),
};

const linkPageSchema = schema("Link Page", {
  start: integer(),
  linkCount: integer(),
  blobCount: integer(),
  links: array(link()),
});

export type LinkPageData = DataOf<typeof linkPageSchema>;

export const objectsCall = {
  parameters: schema("Objects Parameters", {
    schema: link<SchemaObject>(),
    start: integer(),
    limit: integer(),
    blobCount: optional(integer()),
  }),
  result: linkPageSchema,
};

export const schemasCall = {
  parameters: schema("Schemas Parameters", { start: integer(), limit: integer(), blobCount: optional(integer()) }),
  result: linkPageSchema,
};

export const sourcesCall = {
  parameters: schema("Sources Parameters", {
    target: link(),
    start: integer(),
    limit: integer(),
    blobCount: optional(integer()),
  }),
  result: linkPageSchema,
};

export const actionTargetSchema = schema("Action Target", { field: string(), schema: link<SchemaObject>() });

export type ActionTargetData = DataOf<typeof actionTargetSchema>;

export const actionSchema = schema("Action", {
  request: link<SchemaObject>(),
  result: link<SchemaObject>(),
  targets: set(link<TypedObject<ActionTargetData>>()),
});

export type ActionData = DataOf<typeof actionSchema>;

export const actionsCall = {
  parameters: schema("Actions Parameters", {}),
  result: schema("Actions Result", { actions: array(link<TypedObject<ActionData>>()) }),
};

export const performCall = {
  parameters: schema("Perform Parameters", { request: link<TypedObject>() }),
  result: schema("Perform Result", { result: link<TypedObject>(), commits: array(link()) }),
};

export const growthCall = {
  parameters: schema("Growth Parameters", { blobCount: integer() }),
  result: schema("Growth Result", {}),
};
