import { type DataObject, encodeObject, type SchemaObject, typeNameOf } from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { type Blobs, type ClassOf, collectionLike, type Rows } from "./collection.ts";
import { collectionAt, groupingAt, rowsAt } from "./collection-at.ts";
import { CollectionDerivation, KeptRows } from "./collection-derivation.ts";
import { Derivation, groupsReadByAny } from "./derivation.ts";
import { rowsKeptBy } from "./kept-rows.ts";
import { linkTo } from "./links.ts";
import type { MemberType } from "./member-type.ts";
import { fieldOf } from "./row-fields.ts";
import { comparedTypes } from "./value-objects.ts";

function requireKeyAt(rowSchema: SchemaObject, name: string): void {
  const field = fieldOf(rowSchema, name);
  // why: a group is the rows that hold one value, so its key is a value that rows are compared with.
  if (field.optional === true || !comparedTypes.includes(typeNameOf(field)))
    throw new Error(
      `a row of ${rowSchema.title} may hold no link, string, integer or boolean under ${name}, which rows are grouped by`,
    );
}

/**
 * why: not a collection, since what is read of a grouping is what is given of each of its groups, which
 * `rowsOfEachGroup` declares.
 */
export class Grouping<out S extends SchemaObject = SchemaObject> {
  readonly query: RowsGroupedBy<S>;

  constructor(query: RowsGroupedBy<S>) {
    this.query = query;
  }

  /**
   * must: `membersGivenOf` declares what is given of any one group, of the rows it is handed, since it is
   * called once as the rows are declared and for no group in turn.
   */
  rowsOfEachGroup<C extends Blobs>(membersGivenOf: (group: Rows<S>) => C): ClassOf<C> {
    const membersGiven = membersGivenOf(rowsKeptBy(new RowsOfGroup(this)));
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the members are those given of a group, which are of the class of `C` or narrower.
    return collectionLike(membersGiven, new RowsOfEachGroup(this, membersGiven)) as ClassOf<C>;
  }
}

/**
 * why: `ordinal` tells apart groupings of the same rows by the same field. The rows of a group tell their
 * grouping by its link alone, and a collection bound to an input may give, within each group of one grouping,
 * rows of each group of another that the input makes a grouping of the same rows.
 */
class RowsGroupedBy<S extends SchemaObject = SchemaObject> extends Derivation<typeof RowsGroupedBy.schema> {
  static readonly schema = schema("Rows Grouped By", { rows: link(), field: string(), ordinal: integer() });

  static async read(object: RowsGroupedBy["object"]): Promise<Grouping> {
    const { data } = object;
    return new Grouping(new RowsGroupedBy(await rowsAt(data.rows), data.field, data.ordinal));
  }

  readonly of = "rowsGroupedBy";
  readonly rows: Rows<S>;
  readonly field: string;
  readonly ordinal: number;
  readonly object: DataObject<typeof RowsGroupedBy.schema>;

  constructor(rows: Rows<S>, field: string, ordinal: number) {
    requireKeyAt(rows.rowSchema, field);
    super([rows]);
    this.rows = rows;
    this.field = field;
    this.ordinal = ordinal;
    this.object = encodeObject(RowsGroupedBy.schema, { rows: linkTo(rows.query.object), field, ordinal });
  }
}

/**
 * why: declared by the grouping alone, so the rows of a group are of one link wherever the grouping is used.
 * Where a grouping is used within itself, both references made in the inner use are to the inner group.
 */
class RowsOfGroup<S extends SchemaObject = SchemaObject> extends KeptRows<typeof RowsOfGroup.schema, S> {
  static readonly schema = schema("Rows Of Group", { grouping: link() });

  static async read(object: RowsOfGroup["object"]): Promise<Rows<SchemaObject>> {
    const { data } = object;
    return rowsKeptBy(new RowsOfGroup(await groupingAt(data.grouping)));
  }

  readonly of = "rowsOfGroup";
  readonly grouping: Grouping<S>;
  readonly object: DataObject<typeof RowsOfGroup.schema>;

  constructor(grouping: Grouping<S>) {
    super(grouping.query.rows, [grouping], [...grouping.query.groupsRead, grouping]);
    this.grouping = grouping;
    this.object = encodeObject(RowsOfGroup.schema, { grouping: linkTo(grouping.query.object) });
  }
}

class RowsOfEachGroup<S extends SchemaObject = SchemaObject> extends CollectionDerivation<
  typeof RowsOfEachGroup.schema
> {
  static readonly schema = schema("Rows Of Each Group", { grouping: link(), membersGiven: link() });

  static async read(object: RowsOfEachGroup["object"]): Promise<Blobs> {
    const { data } = object;
    const membersGiven = await collectionAt(data.membersGiven);
    const grouping = await groupingAt(data.grouping);
    return collectionLike(membersGiven, new RowsOfEachGroup(grouping, membersGiven));
  }

  readonly of = "rowsOfEachGroup";
  readonly grouping: Grouping<S>;
  readonly membersGiven: Blobs;
  readonly memberType: MemberType;
  readonly object: DataObject<typeof RowsOfEachGroup.schema>;

  constructor(grouping: Grouping<S>, membersGiven: Blobs) {
    const dependencies = [grouping, membersGiven];
    super(
      dependencies,
      groupsReadByAny(dependencies).filter(({ query }) => query.object.link !== grouping.query.object.link),
    );
    this.grouping = grouping;
    this.membersGiven = membersGiven;
    this.memberType = membersGiven.query.memberType;
    this.object = encodeObject(RowsOfEachGroup.schema, {
      grouping: linkTo(grouping.query.object),
      membersGiven: linkTo(membersGiven.query.object),
    });
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export { RowsGroupedBy, RowsOfEachGroup, RowsOfGroup };

export const refusalOfGroupRead = (grouping: Grouping): Error =>
  new Error(
    `the rows of a group of ${grouping.query.rows.rowSchema.title} are read outside what is given of each group`,
  );

/**
 * why: asked of what a collection is declared of, before any of it is read, so a group that nothing gives the rows
 * of is refused whatever rows there are to group.
 */
export function requireEachGroupGiven({ query }: Blobs): void {
  for (const grouping of query.groupsRead) throw refusalOfGroupRead(grouping);
}

export const isGrouping = (dependency: Blobs | Grouping): dependency is Grouping => dependency instanceof Grouping;

export const rowsGroupedBy = <S extends SchemaObject>(rows: Rows<S>, field: string): Grouping<S> =>
  new Grouping(new RowsGroupedBy(rows, field, 0));

export function rowsGroupedApartFrom<S extends SchemaObject>(
  rows: Rows<S>,
  field: string,
  groupings: readonly Grouping[],
): Grouping<S> {
  const links = new Set(groupings.map(({ query }) => query.object.link));
  let grouping = rowsGroupedBy(rows, field);
  while (links.has(grouping.query.object.link))
    grouping = new Grouping(new RowsGroupedBy(rows, field, grouping.query.ordinal + 1));
  return grouping;
}
