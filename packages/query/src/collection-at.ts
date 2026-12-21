import {
  DataObject,
  decodedObjectOf,
  type Implementation,
  Implementations,
  type Link,
  type LinkValue,
  readObject,
  SchemaObject,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";

import { type Blobs, type Rows, requireRows } from "./collection.ts";
import type { CollectionQuery } from "./collection-query.ts";
import { type Grouping, RowsGroupedBy, RowsOfEachGroup, RowsOfGroup } from "./groups.ts";
import { CommittedBlobs, HeldBlobs } from "./held-blobs.ts";
import {
  RowsJoinedAt,
  RowsJoinedAtClosureOf,
  RowsJoinedAtLinksOf,
  RowsJoinedWhere,
  RowsLeftJoinedWhere,
} from "./joins.ts";
import { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin } from "./kept-rows.ts";
import { HeldObjectOfObject, type MemberFunction, ObjectOfBlob, RowOfSchema } from "./member-functions.ts";
import { MembersOf } from "./members-of.ts";
import { RowsOrderedBy } from "./ordering.ts";
import { LinkRows, RowsOfFunction } from "./rows-of-collection.ts";
import { MembersLinkedAt, RowsTaking } from "./taken-fields.ts";
import { RowsUnnestedAt } from "./unnesting.ts";

type SchemasByName = { readonly [name: string]: SchemaObject };

/**
 * why: what a link leads to is told apart by the schema that the object there names, as a schema holds a
 * field to one type and a string to no choice of values.
 */
export type VariantOf<S extends SchemasByName> = {
  readonly [N in keyof S & string]: { readonly of: N; readonly object: DataObject<S[N]> };
}[keyof S & string];

type ClassesOf<U extends { readonly of: string; readonly object: DataObject }, T> = {
  readonly [K in U["of"]]: Implementation<T, Extract<U, { readonly of: K }>["object"]["schema"]>;
};

/**
 * why: made when a link is read and not as the module loads, as the modules of the kinds and the functions import
 * this one and it imports them, so a table made as it loads could read a class not yet declared.
 */
function implementationsOfCollections(): Implementations<Blobs> {
  const classes: ClassesOf<CollectionQuery, Blobs> = {
    heldBlobs: HeldBlobs,
    committedBlobs: CommittedBlobs,
    membersOf: MembersOf,
    rowsOfFunction: RowsOfFunction,
    linkRows: LinkRows,
    membersLinkedAt: MembersLinkedAt,
    rowsWhere: RowsWhere,
    rowsTaking: RowsTaking,
    rowsUnion: RowsUnion,
    rowsJoinedAt: RowsJoinedAt,
    rowsJoinedAtLinksOf: RowsJoinedAtLinksOf,
    rowsJoinedAtClosureOf: RowsJoinedAtClosureOf,
    rowsJoinedWhere: RowsJoinedWhere,
    rowsLeftJoinedWhere: RowsLeftJoinedWhere,
    rowsOrderedBy: RowsOrderedBy,
    rowsUnnestedAt: RowsUnnestedAt,
    rowsWithin: RowsWithin,
    rowsAtMost: RowsAtMost,
    rowsLacking: RowsLacking,
    rowsOfGroup: RowsOfGroup,
    rowsOfEachGroup: RowsOfEachGroup,
  };
  return new Implementations(Object.values(classes));
}

function implementationsOfFunctions(): Implementations<MemberFunction> {
  const classes: ClassesOf<MemberFunction, MemberFunction> = {
    objectOfBlob: ObjectOfBlob,
    rowOfSchema: RowOfSchema,
    heldObjectOfObject: HeldObjectOfObject,
  };
  return new Implementations(Object.values(classes));
}

const refusalOf = (link: Link<unknown>, told: string): Error =>
  new Error(`a query is declared with a link to ${link}, which leads to no ${told}`);

export function readCollection(query: TaggedObject): Promise<Blobs> {
  return implementationsOfCollections().read(query);
}

export async function collectionAt(query: TaggedObject, link: Link<unknown>): Promise<Blobs> {
  return readCollection(await readObject(query, link));
}

/** why: one link is read after another and not all at once, so no read is left running once one is refused. */
export async function valuesAt<T>(
  links: readonly LinkValue<unknown>[],
  valueAt: (link: Link<unknown>) => Promise<T>,
): Promise<T[]> {
  const values: T[] = [];
  for (const { link } of links) values.push(await valueAt(link));
  return values;
}

export async function rowsAt(query: TaggedObject, link: Link<unknown>): Promise<Rows<SchemaObject>> {
  const collection = await collectionAt(query, link);
  requireRows(collection);
  return collection;
}

export async function groupingAt(query: TaggedObject, link: Link<unknown>): Promise<Grouping> {
  return RowsGroupedBy.read(await objectAt(query, link, RowsGroupedBy.schema));
}

export async function functionAt(query: TaggedObject, link: Link<unknown>): Promise<MemberFunction> {
  return implementationsOfFunctions().read(await readObject(query, link));
}

export async function schemaAt(query: TaggedObject, link: Link<unknown>): Promise<SchemaObject> {
  const object = decodedObjectOf(await query.readLinkedBlob(link));
  if (object?.type !== schemaRoot.link) throw refusalOf(link, "schema of rows");
  return new SchemaObject(object);
}

export async function variantAt<S extends SchemasByName>(
  query: TaggedObject,
  link: Link<unknown>,
  schemas: S,
): Promise<VariantOf<S>> {
  const object = await query.readLinkedBlob(link);
  const schemaEntry =
    object instanceof TaggedObject
      ? Object.entries(schemas).find(([, schema]) => schema.link === object.type)
      : undefined;
  if (!(object instanceof TaggedObject) || schemaEntry === undefined)
    throw refusalOf(
      link,
      `object of ${Object.values(schemas)
        .map(({ title }) => title)
        .join(", ")}`,
    );
  const [of, schema] = schemaEntry;
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the name and the schema found are one entry of the schemas, which the compiler does not tie together.
  return { of, object: new DataObject(object, schema) } as VariantOf<S>;
}

export async function objectAt<S extends SchemaObject>(
  query: TaggedObject,
  link: Link<unknown>,
  schema: S,
): Promise<DataObject<S>> {
  return (await variantAt(query, link, { schema })).object;
}
