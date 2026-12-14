import {
  encodeObject,
  type Reader,
  type SchemaObject,
  type TypedObject,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { type Blobs, type ClassOf, collectionLike, membersTold, type Rows } from "./collection.ts";
import { DeclaredRows, KeptRows } from "./declared-rows.ts";
import { distinctGroupsOf } from "./derivation.ts";
import { rowsKeptBy } from "./kept-rows.ts";
import { type LinkedValue, linkTo } from "./linked-values.ts";
import { fieldOf } from "./row-fields.ts";
import { rowsAt, rowsDeclaredAt } from "./rows-declared-at.ts";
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
 * why: the rows of a group are declared by the rows grouped and the field alone, so those declared alike
 * are of one link. Where a grouping is given within one declared alike, the rows of a group read in the
 * inner one are thus those of its own group.
 */
class RowsOfGroup<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof RowsOfGroup.schema>, F> {
  static readonly schema = schema("Rows Of Group", { rows: link(), field: string() });

  static async read({ data }: RowsOfGroup["object"], reader: Reader): Promise<Rows<ValueMap>> {
    return rowsKeptBy(new RowsOfGroup(await rowsAt(reader, data.rows.link), data.field));
  }

  readonly of = "rowsOfGroup";
  readonly field: string;
  readonly object: TypedObject<DataOf<typeof RowsOfGroup.schema>>;

  constructor(rows: Rows<F>, field: string) {
    requireKeyAt(rows.rowSchema, field);
    super(rows);
    this.field = field;
    this.object = encodeObject(RowsOfGroup.schema, { rows: linkTo(rows.formula.object), field });
  }

  override get groupsRead(): readonly RowsOfGroup[] {
    return distinctGroupsOf([...super.groupsRead, this]);
  }
}

class RowsOfEachGroup<F extends ValueMap = ValueMap> extends DeclaredRows<DataOf<typeof RowsOfEachGroup.schema>> {
  static readonly schema = schema("Rows Of Each Group", { group: link(), rows: link() });

  static async read({ data }: RowsOfEachGroup["object"], reader: Reader): Promise<Blobs> {
    const rows = await rowsDeclaredAt(reader, data.rows.link);
    return collectionLike(rows, new RowsOfEachGroup(await rowsAt(reader, data.group.link), rows));
  }

  readonly of = "rowsOfEachGroup";
  readonly group: Rows<F>;
  readonly rows: Blobs;
  readonly object: TypedObject<DataOf<typeof RowsOfEachGroup.schema>>;

  constructor(group: Rows<F>, rows: Blobs) {
    if (group.formula.of !== "rowsOfGroup")
      throw new Error(
        `rows are given of each group, and ${membersTold(group)} that are those of no group are told for it`,
      );
    super();
    this.group = group;
    this.rows = rows;
    this.object = encodeObject(RowsOfEachGroup.schema, {
      group: linkTo(group.formula.object),
      rows: linkTo(rows.formula.object),
    });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.group.formula, this.rows.formula];
  }

  get collectionDependencies(): readonly Blobs[] {
    return [this.group, this.rows];
  }

  override get groupsRead(): readonly RowsOfGroup[] {
    return super.groupsRead.filter(({ object }) => object.link !== this.group.formula.object.link);
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export { RowsOfEachGroup, RowsOfGroup };

export const rowsOfGroup = <F extends ValueMap>(rows: Rows<F>, field: string): Rows<F> =>
  rowsKeptBy(new RowsOfGroup(rows, field));

export const rowsOfEachGroup = <F extends ValueMap, C extends Blobs>(group: Rows<F>, rows: C): ClassOf<C> =>
  // why: the members are those given of a group, which are of the class of `C` or narrower.
  collectionLike(rows, new RowsOfEachGroup(group, rows)) as ClassOf<C>;
