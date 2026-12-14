import {
  encodeObject,
  type Reader,
  type SchemaObject,
  type TypedObject,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { type Blobs, type ClassOf, collectionLike, type Rows } from "./collection.ts";
import { DeclaredRows, KeptRows } from "./declared-rows.ts";
import { Derivation, distinctGroupingsOf } from "./derivation.ts";
import { rowsKeptBy } from "./kept-rows.ts";
import { type LinkedValue, linkTo } from "./linked-values.ts";
import { fieldOf } from "./row-fields.ts";
import { groupingAt, rowsAt, rowsDeclaredAt } from "./rows-declared-at.ts";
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
  readonly formula: RowsGroupedBy<F>;

  constructor(formula: RowsGroupedBy<F>) {
    this.formula = formula;
  }

  /**
   * must: `membersGivenOf` declares what is given of any one group, of the rows it is handed, since it is
   * called once as the rows are declared and for no group in turn.
   */
  rowsOfEachGroup<C extends Blobs>(membersGivenOf: (group: Rows<F>) => C): ClassOf<C> {
    const given = membersGivenOf(rowsKeptBy(new RowsOfGroup(this)));
    // why: the members are those given of a group, which are of the class of `C` or narrower.
    return collectionLike(given, new RowsOfEachGroup(this, given)) as ClassOf<C>;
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
  readonly object: TypedObject<DataOf<typeof RowsGroupedBy.schema>>;

  constructor(rows: Rows<F>, field: string) {
    requireKeyAt(rows.rowSchema, field);
    super();
    this.rows = rows;
    this.field = field;
    this.object = encodeObject(RowsGroupedBy.schema, { rows: linkTo(rows.formula.object), field });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.rows.formula];
  }

  get dependencies(): readonly Blobs[] {
    return [this.rows];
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
  readonly object: TypedObject<DataOf<typeof RowsOfGroup.schema>>;

  constructor(grouping: Grouping<F>) {
    super(grouping.formula.rows);
    this.grouping = grouping;
    this.object = encodeObject(RowsOfGroup.schema, { grouping: linkTo(grouping.formula.object) });
  }

  protected override get linkedValues(): readonly LinkedValue[] {
    return [this.grouping.formula];
  }

  override get dependencies(): readonly Grouping[] {
    return [this.grouping];
  }

  override get groupsRead(): readonly Grouping[] {
    return distinctGroupingsOf([...super.groupsRead, this.grouping]);
  }
}

class RowsOfEachGroup<F extends ValueMap = ValueMap> extends DeclaredRows<DataOf<typeof RowsOfEachGroup.schema>> {
  static readonly schema = schema("Rows Of Each Group", { grouping: link(), given: link() });

  static async read({ data }: RowsOfEachGroup["object"], reader: Reader): Promise<Blobs> {
    const given = await rowsDeclaredAt(reader, data.given.link);
    return collectionLike(given, new RowsOfEachGroup(await groupingAt(reader, data.grouping.link), given));
  }

  readonly of = "rowsOfEachGroup";
  readonly grouping: Grouping<F>;
  readonly given: Blobs;
  readonly object: TypedObject<DataOf<typeof RowsOfEachGroup.schema>>;

  constructor(grouping: Grouping<F>, given: Blobs) {
    super();
    this.grouping = grouping;
    this.given = given;
    this.object = encodeObject(RowsOfEachGroup.schema, {
      grouping: linkTo(grouping.formula.object),
      given: linkTo(given.formula.object),
    });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.grouping.formula, this.given.formula];
  }

  get dependencies(): readonly (Blobs | Grouping)[] {
    return [this.grouping, this.given];
  }

  override get groupsRead(): readonly Grouping[] {
    return super.groupsRead.filter(({ formula }) => formula.object.link !== this.grouping.formula.object.link);
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export { RowsGroupedBy, RowsOfEachGroup, RowsOfGroup };

export const isGrouping = (dependency: Blobs | Grouping): dependency is Grouping => dependency instanceof Grouping;

export const rowsGroupedBy = <F extends ValueMap>(rows: Rows<F>, field: string): Grouping<F> =>
  new Grouping(new RowsGroupedBy(rows, field));
