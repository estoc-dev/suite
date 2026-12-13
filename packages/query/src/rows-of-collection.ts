import { encodeObject, type LinkValue, type SchemaObject, type TypedObject, type ValueMap } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { linkSchema } from "./blob-rows.ts";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { kindOf, LinkedObjects, linkTo } from "./linked-objects.ts";
import { type Members, rowMembersOf } from "./members.ts";
import type { NamedFunction } from "./named-function.ts";
import { requireFieldIn } from "./row-fields.ts";

abstract class RowsOfCollection<
  D extends ValueMap & { readonly collection: LinkValue<unknown> },
> extends DeclaredRows<D> {
  readonly collection: RowsExpression;

  constructor(object: TypedObject<D>, linked: LinkedObjects) {
    super(object, linked);
    this.collection = linked.rowsAt(object.data.collection);
  }

  rowsLinkedAt(_field: string): RowsExpression | undefined {
    return undefined;
  }
}

const rowsOfFunctionKind = schema("Rows Of Function", { collection: link(), name: string(), rowSchema: link() });

/**
 * why: holds the name and not the function, since a queryable keeps the rows of a blob under the name and
 * runs the function its `FunctionTable` holds under it.
 */
class RowsOfFunction extends RowsOfCollection<DataOf<typeof rowsOfFunctionKind>> {
  readonly of = "rowsOfFunction";
  readonly rowSchema: SchemaObject;
  readonly members: Members;

  constructor(object: TypedObject<DataOf<typeof rowsOfFunctionKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.rowSchema = linked.schemaAt(object.data.rowSchema);
    requireFieldIn(this.rowSchema);
    this.members = rowMembersOf(this.rowSchema);
  }
}

const linkRowsKind = schema("Link Rows", { collection: link() });

/** why: a row for each member, so that a collection of members that hold no fields is ordered and joined by the link. */
class LinkRows extends RowsOfCollection<DataOf<typeof linkRowsKind>> {
  readonly of = "linkRows";
  readonly members = rowMembersOf(linkSchema);

  override rowsLinkedAt(field: string): RowsExpression | undefined {
    return field === "link" ? this.collection : undefined;
  }
}

export type { LinkRows, RowsOfFunction };

export const kindsOfRowsOfCollection = {
  rowsOfFunction: kindOf(rowsOfFunctionKind, RowsOfFunction),
  linkRows: kindOf(linkRowsKind, LinkRows),
};

export function rowsOfFunction<F extends ValueMap>(
  collection: RowsExpression,
  { name, rows }: NamedFunction<F>,
): RowsOfFunction {
  return new RowsOfFunction(
    encodeObject(rowsOfFunctionKind, { collection: linkTo(collection.object), name, rowSchema: linkTo(rows) }),
    new LinkedObjects([collection], [], [rows]),
  );
}

export function linkRows(collection: RowsExpression): LinkRows {
  return new LinkRows(
    encodeObject(linkRowsKind, { collection: linkTo(collection.object) }),
    new LinkedObjects([collection]),
  );
}
