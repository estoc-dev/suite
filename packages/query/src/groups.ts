import { encodeObject, type SchemaObject, type TypedObject, typeNameOf, type ValueMap } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { type Blobs, type ClassOf, collectionLike, membersTold, type Rows } from "./collection.ts";
import { DeclaredRows, distinctGroupsOf, KeptRows } from "./declared-rows.ts";
import { rowsKeptBy } from "./kept-rows.ts";
import { kindOf } from "./linked-objects.ts";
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

const rowsOfGroupKind = schema("Rows Of Group", { rows: link(), field: string() });

/**
 * why: the rows of a group are declared by the rows grouped and the field alone, so those declared alike
 * are of one link. Where a grouping is given within one declared alike, the rows of a group read in the
 * inner one are thus those of its own group.
 */
class RowsOfGroup<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof rowsOfGroupKind>, F> {
  readonly of = "rowsOfGroup";
  readonly field: string;
  readonly object: TypedObject<DataOf<typeof rowsOfGroupKind>>;

  constructor(rows: Rows<F>, field: string) {
    requireKeyAt(rows.rowSchema, field);
    super(rows);
    this.field = field;
    this.object = encodeObject(rowsOfGroupKind, { rows: linkTo(rows.expression.object), field });
  }

  override get groupsRead(): readonly RowsOfGroup[] {
    return distinctGroupsOf([...super.groupsRead, this]);
  }
}

const rowsOfEachGroupKind = schema("Rows Of Each Group", { group: link(), rows: link() });

class RowsOfEachGroup<F extends ValueMap = ValueMap> extends DeclaredRows<DataOf<typeof rowsOfEachGroupKind>> {
  readonly of = "rowsOfEachGroup";
  readonly group: Rows<F>;
  readonly rows: Blobs;
  readonly object: TypedObject<DataOf<typeof rowsOfEachGroupKind>>;

  constructor(group: Rows<F>, rows: Blobs) {
    if (group.expression.of !== "rowsOfGroup")
      throw new Error(
        `rows are given of each group, and ${membersTold(group)} that are those of no group are told for it`,
      );
    super();
    this.group = group;
    this.rows = rows;
    this.object = encodeObject(rowsOfEachGroupKind, {
      group: linkTo(group.expression.object),
      rows: linkTo(rows.expression.object),
    });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.group.expression, this.rows.expression];
  }

  get collectionDependencies(): readonly Blobs[] {
    return [this.group, this.rows];
  }

  override get groupsRead(): readonly RowsOfGroup[] {
    return super.groupsRead.filter(({ object }) => object.link !== this.group.expression.object.link);
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export type { RowsOfEachGroup, RowsOfGroup };

export const kindsOfGroupRows = {
  rowsOfGroup: kindOf(rowsOfGroupKind, ({ data }, linked) =>
    rowsKeptBy(new RowsOfGroup(linked.rowsAt(data.rows), data.field)),
  ),
  rowsOfEachGroup: kindOf(rowsOfEachGroupKind, ({ data }, linked) => {
    const rows = linked.collectionAt(data.rows);
    return collectionLike(rows, new RowsOfEachGroup(linked.rowsAt(data.group), rows));
  }),
};

export const rowsOfGroup = <F extends ValueMap>(rows: Rows<F>, field: string): Rows<F> =>
  rowsKeptBy(new RowsOfGroup(rows, field));

export const rowsOfEachGroup = <F extends ValueMap, C extends Blobs>(group: Rows<F>, rows: C): ClassOf<C> =>
  // why: the members are those given of a group, which are of the class of `C` or narrower.
  collectionLike(rows, new RowsOfEachGroup(group, rows)) as ClassOf<C>;
