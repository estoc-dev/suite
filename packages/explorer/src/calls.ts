import type { Schema, ValueMap } from "@estoc/object";
import { any, array, bytes, type DataOf, integer, link, optional, schema, string } from "@estoc/schema";

/** must: a caller gives each call an `id` that no call still waiting on the same channel has. */
export const callSchema = schema("Call", { id: integer(), name: string(), parameters: any() });

export const replySchema = schema("Reply", { id: integer(), result: optional(any()), error: optional(string()) });

export interface CallKind<P extends ValueMap, R extends ValueMap> {
  readonly name: string;
  readonly parameters: Schema<P>;
  readonly result: Schema<R>;
}

export const blobCall = {
  name: "blob",
  parameters: schema("Blob Parameters", { link: link() }),
  result: schema("Blob Result", { bytes: optional(bytes()) }),
};

export const listsCall = {
  name: "lists",
  parameters: schema("Lists Parameters", {}),
  result: schema("Lists Result", { lists: array(bytes()) }),
};

export const listSchema = schema("List", {
  name: string(),
  rows: link<Schema>(),
  order: array(string()),
});

export type ListData = DataOf<typeof listSchema>;

export const pageCall = {
  name: "page",
  parameters: schema("Page Parameters", {
    list: string(),
    start: integer(),
    limit: integer(),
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
 * of the objects that the links of that field are to; no reader checks its shape.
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
