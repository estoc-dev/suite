import { type EncodedObject, encodeObject, type SchemaObject, typeNameOf } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { KeptRows } from "./kept-rows.ts";
import { LinkedObjects, linkTo } from "./linked-objects.ts";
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
 * why: what is given of each group is told once, of rows that stand for those of any one group. So a
 * group is the rows that hold one value under the field, and no object of its own.
 */
class RowsOfGroup extends KeptRows<DataOf<typeof rowsOfGroupKind>> {
  readonly of = "rowsOfGroup";

  constructor(object: EncodedObject<DataOf<typeof rowsOfGroupKind>>, linked: LinkedObjects) {
    super(object, linked);
    requireKeyAt(this.rowSchema, object.data.field);
  }
}

const rowsOfEachGroupKind = schema("Rows Of Each Group", { group: link(), rows: link() });

/**
 * must: tell the rows of `group` within `rows` by the object it is and not by what it holds, as two
 * groupings that are declared alike each have rows of their own.
 */
class RowsOfEachGroup extends DeclaredRows<DataOf<typeof rowsOfEachGroupKind>> {
  readonly of = "rowsOfEachGroup";
  readonly group: RowsOfGroup;
  readonly rows: RowsExpression;
  readonly rowSchema: SchemaObject;

  constructor(object: EncodedObject<DataOf<typeof rowsOfEachGroupKind>>, linked: LinkedObjects) {
    super(object, linked);
    const group = linked.rowsAt(object.data.group);
    if (group.of !== "rowsOfGroup")
      throw new Error(
        `rows are given of each group, and rows of ${group.rowSchema.title} that are those of no group are told for it`,
      );
    this.group = group;
    this.rows = linked.rowsAt(object.data.rows);
    this.rowSchema = this.rows.rowSchema;
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export type { RowsOfEachGroup, RowsOfGroup };

/**
 * why: the rows of a group are made here for each call, so those of one grouping stand in what is given
 * of that grouping alone.
 */
export function rowsOfEachGroup(
  rows: RowsExpression,
  field: string,
  rowsGivenOf: (group: RowsOfGroup) => RowsExpression,
): RowsOfEachGroup {
  const group = new RowsOfGroup(
    encodeObject(rowsOfGroupKind, { rows: linkTo(rows.object), field }),
    new LinkedObjects([rows]),
  );
  const rowsGiven = rowsGivenOf(group);
  return new RowsOfEachGroup(
    encodeObject(rowsOfEachGroupKind, { group: linkTo(group.object), rows: linkTo(rowsGiven.object) }),
    new LinkedObjects([group, rowsGiven]),
  );
}
