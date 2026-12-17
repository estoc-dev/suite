import {
  DataObject,
  type Implementation,
  Implementations,
  type Link,
  type LinkValue,
  type Reader,
  readBlob,
  SchemaObject,
  schemaRoot,
  taggedObjectOf,
  type ValueMap,
} from "@estoc/object";
import type { DataOf } from "@estoc/schema";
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
  readonly [N in keyof S & string]: { readonly of: N; readonly object: DataObject<DataOf<S[N]>> };
}[keyof S & string];

type ClassesOf<U extends { readonly of: string; readonly object: DataObject }, T> = {
  readonly [K in U["of"]]: Implementation<T, Extract<U, { readonly of: K }>["object"]["data"]>;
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

export function collectionAt(reader: Reader, link: Link<unknown>): Promise<Blobs> {
  return implementationsOfCollections().read(link, reader);
}

/** why: one link is read after another and not all at once, so no read is left running once one is refused. */
export async function valuesAt<T>(
  reader: Reader,
  links: readonly LinkValue<unknown>[],
  valueAt: (reader: Reader, link: Link<unknown>) => Promise<T>,
): Promise<T[]> {
  const values: T[] = [];
  for (const { link } of links) values.push(await valueAt(reader, link));
  return values;
}

export async function rowsAt(reader: Reader, link: Link<unknown>): Promise<Rows<ValueMap>> {
  const collection = await collectionAt(reader, link);
  requireRows(collection);
  return collection;
}

export async function groupingAt(reader: Reader, link: Link<unknown>): Promise<Grouping> {
  return RowsGroupedBy.read(await objectAt(reader, link, RowsGroupedBy.schema), reader);
}

export function functionAt(reader: Reader, link: Link<unknown>): Promise<MemberFunction> {
  return implementationsOfFunctions().read(link, reader);
}

export async function schemaAt(reader: Reader, link: Link<unknown>): Promise<SchemaObject> {
  const object = taggedObjectOf(await readBlob(reader, link));
  if (object?.descriptor !== schemaRoot.link) throw refusalOf(link, "schema of rows");
  return new SchemaObject(object);
}

export async function variantAt<S extends SchemasByName>(
  reader: Reader,
  link: Link<unknown>,
  schemas: S,
): Promise<VariantOf<S>> {
  const object = taggedObjectOf(await readBlob(reader, link));
  const schemaEntry = Object.entries(schemas).find(([, schema]) => schema.link === object?.descriptor);
  if (object === undefined || schemaEntry === undefined)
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
  reader: Reader,
  link: Link<unknown>,
  schema: S,
): Promise<DataObject<DataOf<S>>> {
  return (await variantAt(reader, link, { schema })).object;
}
