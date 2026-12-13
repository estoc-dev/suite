import { encodeObject, type SchemaObject, type TypedObject, typeNameOf } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { DeclaredRows, distinctGroupsOf, kindOfRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { KeptRows } from "./kept-rows.ts";
import { LinkedObjects, linkTo } from "./linked-objects.ts";
import { type Members, membersTold, rowSchemaOf } from "./members.ts";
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
class RowsOfGroup extends KeptRows<DataOf<typeof rowsOfGroupKind>> {
  readonly of = "rowsOfGroup";

  constructor(object: TypedObject<DataOf<typeof rowsOfGroupKind>>, linked: LinkedObjects) {
    super(object, linked);
    requireKeyAt(rowSchemaOf(this.members), object.data.field);
  }

  override get groupsRead(): readonly RowsOfGroup[] {
    return distinctGroupsOf([...super.groupsRead, this]);
  }
}

const rowsOfEachGroupKind = schema("Rows Of Each Group", { group: link(), rows: link() });

class RowsOfEachGroup extends DeclaredRows<DataOf<typeof rowsOfEachGroupKind>> {
  readonly of = "rowsOfEachGroup";
  readonly group: RowsOfGroup;
  readonly rows: RowsExpression;
  readonly members: Members;

  constructor(object: TypedObject<DataOf<typeof rowsOfEachGroupKind>>, linked: LinkedObjects) {
    super(object, linked);
    const group = linked.rowsAt(object.data.group);
    if (group.of !== "rowsOfGroup")
      throw new Error(
        `rows are given of each group, and ${membersTold(group.members)} that are those of no group are told for it`,
      );
    this.group = group;
    this.rows = linked.rowsAt(object.data.rows);
    this.members = this.rows.members;
  }

  override get groupsRead(): readonly RowsOfGroup[] {
    return super.groupsRead.filter(({ object }) => object.link !== this.group.object.link);
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export type { RowsOfEachGroup, RowsOfGroup };

export const kindsOfGroupRows = {
  rowsOfGroup: kindOfRows(rowsOfGroupKind, RowsOfGroup),
  rowsOfEachGroup: kindOfRows(rowsOfEachGroupKind, RowsOfEachGroup),
};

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
