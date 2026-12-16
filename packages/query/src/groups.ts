import {
  type DataObject,
  encodeObject,
  type Reader,
  type SchemaObject,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { type Blobs, type ClassOf, collectionLike, type Rows } from "./collection.ts";
import { collectionAt, groupingAt, rowsAt } from "./collection-at.ts";
import { CollectionDerivation, KeptRows } from "./collection-derivation.ts";
import { Derivation, distinctGroupingsOf, groupsReadByAny } from "./derivation.ts";
import { rowsKeptBy } from "./kept-rows.ts";
import { type LinkedValue, linkTo } from "./linked-values.ts";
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
export class Grouping<out F extends ValueMap = ValueMap> {
  readonly query: RowsGroupedBy<F>;

  constructor(query: RowsGroupedBy<F>) {
    this.query = query;
  }

  /**
   * must: `membersGivenOf` declares what is given of any one group, of the rows it is handed, since it is
   * called once as the rows are declared and for no group in turn.
   */
  rowsOfEachGroup<C extends Blobs>(membersGivenOf: (group: Rows<F>) => C): ClassOf<C> {
    const membersGiven = membersGivenOf(rowsKeptBy(new RowsOfGroup(this)));
    // why: the members are those given of a group, which are of the class of `C` or narrower.
    return collectionLike(membersGiven, new RowsOfEachGroup(this, membersGiven)) as ClassOf<C>;
  }
}

class RowsGroupedBy<F extends ValueMap = ValueMap> extends Derivation<DataOf<typeof RowsGroupedBy.schema>> {
  static readonly schema = schema("Rows Grouped By", { rows: link(), field: string() });

  static async read({ data }: RowsGroupedBy["object"], reader: Reader): Promise<Grouping> {
    return new Grouping(new RowsGroupedBy(await rowsAt(reader, data.rows.link), data.field));
  }

  readonly of = "rowsGroupedBy";
  readonly rows: Rows<F>;
  readonly field: string;
  readonly object: DataObject<DataOf<typeof RowsGroupedBy.schema>>;

  constructor(rows: Rows<F>, field: string) {
    requireKeyAt(rows.rowSchema, field);
    super([rows]);
    this.rows = rows;
    this.field = field;
    this.object = encodeObject(RowsGroupedBy.schema, { rows: linkTo(rows.query.object), field });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.rows.query];
  }
}

/**
 * why: the rows of a group are declared by the grouping alone, so those of one grouping are of one link.
 * Where what is given of each group of a grouping is given within what is given of each of its groups, the
 * rows of a group read in the inner one are thus those of its own group.
 */
class RowsOfGroup<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof RowsOfGroup.schema>, F> {
  static readonly schema = schema("Rows Of Group", { grouping: link() });

  static async read({ data }: RowsOfGroup["object"], reader: Reader): Promise<Rows<ValueMap>> {
    return rowsKeptBy(new RowsOfGroup(await groupingAt(reader, data.grouping.link)));
  }

  readonly of = "rowsOfGroup";
  readonly grouping: Grouping<F>;
  readonly object: DataObject<DataOf<typeof RowsOfGroup.schema>>;

  constructor(grouping: Grouping<F>) {
    super(grouping.query.rows, [grouping], distinctGroupingsOf([...groupsReadByAny([grouping]), grouping]));
    this.grouping = grouping;
    this.object = encodeObject(RowsOfGroup.schema, { grouping: linkTo(grouping.query.object) });
  }

  protected override get linkedValues(): readonly LinkedValue[] {
    return [this.grouping.query];
  }
}

class RowsOfEachGroup<F extends ValueMap = ValueMap> extends CollectionDerivation<
  DataOf<typeof RowsOfEachGroup.schema>
> {
  static readonly schema = schema("Rows Of Each Group", { grouping: link(), membersGiven: link() });

  static async read({ data }: RowsOfEachGroup["object"], reader: Reader): Promise<Blobs> {
    const membersGiven = await collectionAt(reader, data.membersGiven.link);
    const grouping = await groupingAt(reader, data.grouping.link);
    return collectionLike(membersGiven, new RowsOfEachGroup(grouping, membersGiven));
  }

  readonly of = "rowsOfEachGroup";
  readonly grouping: Grouping<F>;
  readonly membersGiven: Blobs;
  readonly object: DataObject<DataOf<typeof RowsOfEachGroup.schema>>;

  constructor(grouping: Grouping<F>, membersGiven: Blobs) {
    const dependencies = [grouping, membersGiven];
    super(
      dependencies,
      groupsReadByAny(dependencies).filter(({ query }) => query.object.link !== grouping.query.object.link),
    );
    this.grouping = grouping;
    this.membersGiven = membersGiven;
    this.object = encodeObject(RowsOfEachGroup.schema, {
      grouping: linkTo(grouping.query.object),
      membersGiven: linkTo(membersGiven.query.object),
    });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.grouping.query, this.membersGiven.query];
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export { RowsGroupedBy, RowsOfEachGroup, RowsOfGroup };

export const isGrouping = (dependency: Blobs | Grouping): dependency is Grouping => dependency instanceof Grouping;

export const rowsGroupedBy = <F extends ValueMap>(rows: Rows<F>, field: string): Grouping<F> =>
  new Grouping(new RowsGroupedBy(rows, field));
