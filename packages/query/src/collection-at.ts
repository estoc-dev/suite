import {
  DataObject,
  type Implementation,
  Implementations,
  type Link,
  Reference,
  readObject,
  SchemaObject,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";

import { type Blobs, type Rows, requireRows } from "./collection.ts";
import type { CollectionQuery } from "./collection-query.ts";
import { type Grouping, RowsGroupedBy, RowsOfEachGroup, RowsOfGroup } from "./groups.ts";
import { CommittedBlobs, CommittedRoots, HeldBlobs } from "./held-blobs.ts";
import { ClosureOf, Input, MembersBoundTo } from "./input.ts";
import {
  RowsJoinedAt,
  RowsJoinedAtClosureOf,
  RowsJoinedAtLinksOf,
  RowsJoinedWhere,
  RowsLeftJoinedWhere,
} from "./joins.ts";
import { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin } from "./kept-rows.ts";
import { HeldObjectOfObject, type MemberFunction, ObjectOfBlob, RowOfSchema } from "./member-functions.ts";
import { blobType, linkedTypeSchema, type MemberType, memberTypeSchemas, objectType, RowType } from "./member-type.ts";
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
    committedRoots: CommittedRoots,
    input: Input,
    closureOf: ClosureOf,
    membersBoundTo: MembersBoundTo,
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

export async function collectionAt(reference: Reference<unknown>): Promise<Blobs> {
  return readCollection(await readObject(reference));
}

/** why: one reference is read after another and not all at once, so no read is left running once one is refused. */
export async function valuesAt<T>(
  references: readonly Reference<unknown>[],
  valueAt: (reference: Reference<unknown>) => Promise<T>,
): Promise<T[]> {
  const values: T[] = [];
  for (const reference of references) values.push(await valueAt(reference));
  return values;
}

export async function rowsAt(reference: Reference<unknown>): Promise<Rows<SchemaObject>> {
  const collection = await collectionAt(reference);
  requireRows(collection);
  return collection;
}

export async function groupingAt(reference: Reference<unknown>): Promise<Grouping> {
  return RowsGroupedBy.read(await objectAt(reference, RowsGroupedBy.schema));
}

export async function functionAt(reference: Reference<unknown>): Promise<MemberFunction> {
  return implementationsOfFunctions().read(await readObject(reference));
}

export async function schemaAt(reference: Reference<unknown>): Promise<SchemaObject> {
  const object = await reference.read();
  if (!(object instanceof TaggedObject) || object.type !== schemaRoot.link)
    throw refusalOf(reference.link, "schema of rows");
  return new SchemaObject(object);
}

export function readMemberType(memberType: TaggedObject): Promise<MemberType> {
  return memberTypeAt(Reference.fromBlob(memberType));
}

export async function memberTypeAt(reference: Reference<unknown>): Promise<MemberType> {
  const told = await variantAt(reference, memberTypeSchemas);
  switch (told.of) {
    case "blob":
      return blobType;
    case "object":
      return objectType;
    case "row": {
      const { rowSchema, links } = told.object.data;
      const linkedTypes = await valuesAt(links, async (linkedType) => {
        const { data } = await objectAt(linkedType, linkedTypeSchema);
        return [data.field, await memberTypeAt(data.type)] as const;
      });
      const memberType = new RowType(await schemaAt(rowSchema), linkedTypes);
      // why: a type is written as one object, so one written otherwise is not read as the type that it would
      // be written as here, which is of another link.
      if (memberType.object.link !== reference.link)
        throw new Error(
          `a query is declared with a link to ${reference.link}, which leads to a type of rows that is written again as ${memberType.object.link}, so it is not written as a type is`,
        );
      return memberType;
    }
  }
}

export async function variantAt<S extends SchemasByName>(
  reference: Reference<unknown>,
  schemas: S,
): Promise<VariantOf<S>> {
  const object = await reference.read();
  const schemaEntry =
    object instanceof TaggedObject
      ? Object.entries(schemas).find(([, schema]) => schema.link === object.type)
      : undefined;
  if (!(object instanceof TaggedObject) || schemaEntry === undefined)
    throw refusalOf(
      reference.link,
      `object of ${Object.values(schemas)
        .map(({ title }) => title)
        .join(", ")}`,
    );
  const [of, schema] = schemaEntry;
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the name and the schema found are one entry of the schemas, which the compiler does not tie together.
  return { of, object: new DataObject(object, schema) } as VariantOf<S>;
}

export async function objectAt<S extends SchemaObject>(
  reference: Reference<unknown>,
  schema: S,
): Promise<DataObject<S>> {
  return (await variantAt(reference, { schema })).object;
}
