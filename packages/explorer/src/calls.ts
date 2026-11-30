import type { Schema, ValueMap } from "@estoc/object";
import { any, array, bytes, type DataOf, integer, link, optional, schema, string } from "@estoc/schema";

/** `id` is one that no call still waiting on the same channel has. */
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

/** Each of `lists` is the bytes of a List. */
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

/**
 * - `blobCount` of the result is how many blobs the page is of: the first so many that the store
 *   holds, in the order they were written.
 * - The page is of the first `blobCount` blobs where the parameters give a count, so it is the page
 *   that was read while the store held that many, whatever was written since. Where they give none
 *   it is of all the blobs the store holds when the call is answered.
 * - A `start` below zero counts from the end of the list.
 */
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

/**
 * A page of links, sorted as links are. `start` and `blobCount` are as those of a page of a list,
 * in the parameters and in the result, and `linkCount` is how many links the page is of.
 */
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

/** The page is of what the store holds that links to `target`. */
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

/** Each of `actions` is the bytes of an Action. */
export const actionsCall = {
  name: "actions",
  parameters: schema("Actions Parameters", {}),
  result: schema("Actions Result", { actions: array(bytes()) }),
};

/**
 * `targetSchemas` is a map. Under the name of a field of the request it holds a link to the schema
 * that each link of that field is to an object of. Where the map leaves out a field of links, the
 * schema of what those links are to is unspecified.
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
