import {
  type Link,
  type LinkValue,
  type Reader,
  readBlob,
  SchemaObject,
  schemaRoot,
  TypedObject,
  untypedObjectOf,
  type ValueMap,
} from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import { type Blobs, type Rows, requireRows } from "./collection.ts";
import type { RowsExpression } from "./formula.ts";
import { RowsOfEachGroup, RowsOfGroup } from "./groups.ts";
import { HeldBlobs, PlacedBlobs } from "./held-blobs.ts";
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
  readonly [N in keyof S & string]: { readonly of: N; readonly object: TypedObject<DataOf<S[N]>> };
}[keyof S & string];

export interface ClassOfObject<D extends ValueMap, T> {
  readonly schema: SchemaObject<D>;
  /**
   * why: makes what is declared of what the links of the object lead to and of its other fields, as where it
   * is first declared, and so writes the object again. That object is the one read, as an object is read of no
   * bytes but those it is written to.
   */
  fromObject(object: TypedObject<D>, linked: LinkedObjects): Promise<T>;
}

type ClassesOf<U extends { readonly of: string; readonly object: TypedObject }, T> = {
  readonly [K in U["of"]]: ClassOfObject<Extract<U, { readonly of: K }>["object"]["data"], T>;
};

const classesOfRows: ClassesOf<RowsExpression, Blobs> = {
  heldBlobs: HeldBlobs,
  placedBlobs: PlacedBlobs,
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

const classesOfFunctions: ClassesOf<MemberFunction, MemberFunction> = {
  objectOfBlob: ObjectOfBlob,
  rowOfSchema: RowOfSchema,
  heldObjectOfObject: HeldObjectOfObject,
};

const classNamedBy = <T>(
  classes: { readonly [of: string]: ClassOfObject<ValueMap, T> },
  kind: Link<unknown> | undefined,
): ClassOfObject<ValueMap, T> | undefined => Object.values(classes).find(({ schema }) => schema.link === kind);

const refusalOf = (link: Link<unknown>, told: string): Error =>
  new Error(`rows are declared with a link to ${link}, which leads to no ${told}`);

export class LinkedObjects {
  readonly #reader: Reader;

  constructor(reader: Reader) {
    this.#reader = reader;
  }

  collectionAt({ link }: LinkValue<unknown>): Promise<Blobs> {
    return this.#declaredAt(classesOfRows, link, "rows");
  }

  async rowsAt(link: LinkValue<unknown>): Promise<Rows<ValueMap>> {
    const collection = await this.collectionAt(link);
    requireRows(collection);
    return collection;
  }

  functionAt({ link }: LinkValue<unknown>): Promise<MemberFunction> {
    return this.#declaredAt(classesOfFunctions, link, "function");
  }

  async schemaAt({ link }: LinkValue<unknown>): Promise<SchemaObject> {
    const blob = await readBlob(this.#reader, link);
    if (untypedObjectOf(blob)?.kind !== schemaRoot.link) throw refusalOf(link, "schema of rows");
    return new SchemaObject(blob);
  }

  async variantAt<S extends SchemasByName>({ link }: LinkValue<unknown>, schemas: S): Promise<VariantOf<S>> {
    const blob = await readBlob(this.#reader, link);
    const kind = untypedObjectOf(blob)?.kind;
    const named = Object.entries(schemas).find(([, schema]) => schema.link === kind);
    if (named === undefined)
      throw refusalOf(
        link,
        `object of ${Object.values(schemas)
          .map(({ title }) => title)
          .join(", ")}`,
      );
    const [of, schema] = named;
    // why: the name and the schema found are one entry of the schemas, which the compiler does not tie together.
    return { of, object: new TypedObject(blob, schema) } as VariantOf<S>;
  }

  async objectAt<S extends SchemaObject>(link: LinkValue<unknown>, schema: S): Promise<TypedObject<DataOf<S>>> {
    return (await this.variantAt(link, { schema })).object;
  }

  async #declaredAt<T>(
    classes: { readonly [of: string]: ClassOfObject<ValueMap, T> },
    link: Link<unknown>,
    told: string,
  ): Promise<T> {
    const blob = await readBlob(this.#reader, link);
    const declaring = classNamedBy(classes, untypedObjectOf(blob)?.kind);
    if (declaring === undefined) throw refusalOf(link, told);
    return declaring.fromObject(new TypedObject(blob, declaring.schema), this);
  }
}

export async function rowsDeclaredAt(reader: Reader, link: Link<unknown>): Promise<Blobs> {
  const blob = await readBlob(reader, link);
  const declaring = classNamedBy(classesOfRows, untypedObjectOf(blob)?.kind);
  if (declaring === undefined) throw new Error(`the blob at ${link} is no object of a schema that declares rows`);
  return declaring.fromObject(new TypedObject(blob, declaring.schema), new LinkedObjects(reader));
}
