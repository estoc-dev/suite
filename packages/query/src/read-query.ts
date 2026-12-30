import {
  type Blob,
  DataObject,
  type Implementation,
  Implementations,
  type Link,
  type LinkValue,
  SchemaObject,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { type Grouping, RowsGroupedBy, RowsOfEachGroup, RowsOfGroup } from "./groups.ts";
import { Arrivals, ClosureOf, Input } from "./input.ts";
import {
  RowsJoinedAt,
  RowsJoinedAtClosureOf,
  RowsJoinedAtLinksOf,
  RowsJoinedWhere,
  RowsLeftJoinedWhere,
} from "./joins.ts";
import { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin } from "./kept-rows.ts";
import {
  HeldBlobOfBlob,
  HeldObjectOfObject,
  type MemberFunction,
  ObjectOfBlob,
  RowOfSchema,
} from "./member-functions.ts";
import { blobType, linkedTypeSchema, type MemberType, memberTypeSchemas, objectType, RowType } from "./member-type.ts";
import { MembersOf } from "./members-of.ts";
import { RowsOrderedBy } from "./ordering.ts";
import { type Query, type RowQuery, requireRowQuery } from "./queries.ts";
import type { QueryNode } from "./query-node.ts";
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
function implementationsOfQueries(): Implementations<Query> {
  const classes: ClassesOf<QueryNode, Query> = {
    input: Input,
    arrivals: Arrivals,
    closureOf: ClosureOf,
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
    heldBlobOfBlob: HeldBlobOfBlob,
  };
  return new Implementations(Object.values(classes));
}

const refusalOf = (link: Link<unknown>, told: string): Error =>
  new Error(`a query is declared with a link to ${link}, which leads to no ${told}`);

export function readQuery(object: TaggedObject): Promise<Query> {
  return implementationsOfQueries().read(object);
}

export async function readLinkedQuery(object: TaggedObject, { link }: LinkValue): Promise<Query> {
  return readQuery(await object.readLinkedObject(link));
}

export async function readLinkedRowQuery(object: TaggedObject, link: LinkValue): Promise<RowQuery<SchemaObject>> {
  const query = await readLinkedQuery(object, link);
  requireRowQuery(query);
  return query;
}

export async function readLinkedGrouping(object: TaggedObject, link: LinkValue): Promise<Grouping> {
  return RowsGroupedBy.read(await readLinkedDataObject(object, link, RowsGroupedBy.schema));
}

export async function readLinkedFunction(object: TaggedObject, { link }: LinkValue): Promise<MemberFunction> {
  return implementationsOfFunctions().read(await object.readLinkedObject(link));
}

export async function readLinkedSchema(object: TaggedObject, { link }: LinkValue): Promise<SchemaObject> {
  const schema = await object.readLinkedBlob(link);
  if (!(schema instanceof TaggedObject) || schema.type !== schemaRoot.link) throw refusalOf(link, "schema of rows");
  return new SchemaObject(schema);
}

export async function readMemberType(memberType: Blob): Promise<MemberType> {
  const told = readVariant(memberType, memberTypeSchemas);
  switch (told.of) {
    case "blob":
      return blobType;
    case "object":
      return objectType;
    case "row": {
      const { rowSchema, links } = told.object.data;
      const linkedTypes = await Array.fromAsync(links, async (link) => {
        const linkedType = await readLinkedDataObject(told.object, link, linkedTypeSchema);
        return [linkedType.data.field, await readLinkedMemberType(linkedType, linkedType.data.type)] as const;
      });
      const rowType = new RowType(await readLinkedSchema(told.object, rowSchema), linkedTypes);
      // why: a type is written as one object, so one written otherwise is not read as the type that it would
      // be written as here, which is of another link.
      if (rowType.object.link !== memberType.link)
        throw new Error(
          `a query is declared with a link to ${memberType.link}, which leads to a type of rows that is written again as ${rowType.object.link}, so it is not written as a type is`,
        );
      return rowType;
    }
  }
}

export async function readLinkedMemberType(object: TaggedObject, { link }: LinkValue): Promise<MemberType> {
  return readMemberType(await object.readLinkedBlob(link));
}

function readVariant<S extends SchemasByName>(blob: Blob, schemas: S): VariantOf<S> {
  const schemaEntry =
    blob instanceof TaggedObject ? Object.entries(schemas).find(([, schema]) => schema.link === blob.type) : undefined;
  if (!(blob instanceof TaggedObject) || schemaEntry === undefined)
    throw refusalOf(
      blob.link,
      `object of ${Object.values(schemas)
        .map(({ title }) => title)
        .join(", ")}`,
    );
  const [of, schema] = schemaEntry;
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the name and the schema found are one entry of the schemas, which the compiler does not tie together.
  return { of, object: new DataObject(blob, schema) } as VariantOf<S>;
}

export async function readLinkedVariant<S extends SchemasByName>(
  object: TaggedObject,
  { link }: LinkValue,
  schemas: S,
): Promise<VariantOf<S>> {
  return readVariant(await object.readLinkedBlob(link), schemas);
}

export async function readLinkedDataObject<S extends SchemaObject>(
  object: TaggedObject,
  link: LinkValue,
  schema: S,
): Promise<DataObject<S>> {
  return (await readLinkedVariant(object, link, { schema })).object;
}
