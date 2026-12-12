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
 * why: what is given of each group is told once, of rows that stand for those of any one group. They are
 * declared by the rows grouped and the field alone, and not apart for each grouping, so rows declared alike
 * are of one link. Where a grouping is given within one declared alike, the rows of a group read in the
 * inner one are thus those of its own group.
 */
class RowsOfGroup extends KeptRows<DataOf<typeof rowsOfGroupKind>> {
  readonly of = "rowsOfGroup";

  constructor(object: EncodedObject<DataOf<typeof rowsOfGroupKind>>, linked: LinkedObjects) {
    super(object, linked);
    requireKeyAt(this.rowSchema, object.data.field);
  }
}

const rowsOfEachGroupKind = schema("Rows Of Each Group", { group: link(), rows: link() });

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
 * why: the rows of a group are made here alone and handed to `rowsGivenOf`, so a caller comes by them
 * where it tells what is given of each group.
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
