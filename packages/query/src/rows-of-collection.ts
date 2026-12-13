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

  constructor(object: TypedObject<D>, linked: LinkedObjects, collection: RowsExpression) {
    super(object, linked);
    this.collection = collection;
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

  constructor(collection: RowsExpression, name: string, rowSchema: SchemaObject) {
    super(
      encodeObject(rowsOfFunctionKind, { collection: linkTo(collection.object), name, rowSchema: linkTo(rowSchema) }),
      new LinkedObjects([collection], [], [rowSchema]),
      collection,
    );
    this.rowSchema = rowSchema;
    requireFieldIn(rowSchema);
    this.members = rowMembersOf(rowSchema);
  }
}

const linkRowsKind = schema("Link Rows", { collection: link() });

/** why: a row for each member, so that a collection of members that hold no fields is ordered and joined by the link. */
class LinkRows extends RowsOfCollection<DataOf<typeof linkRowsKind>> {
  readonly of = "linkRows";
  readonly members = rowMembersOf(linkSchema);

  constructor(collection: RowsExpression) {
    super(
      encodeObject(linkRowsKind, { collection: linkTo(collection.object) }),
      new LinkedObjects([collection]),
      collection,
    );
  }

  override rowsLinkedAt(field: string): RowsExpression | undefined {
    return field === "link" ? this.collection : undefined;
  }
}

export type { LinkRows, RowsOfFunction };

export const kindsOfRowsOfCollection = {
  rowsOfFunction: kindOf(
    rowsOfFunctionKind,
    ({ data }, linked) =>
      new RowsOfFunction(linked.rowsAt(data.collection), data.name, linked.schemaAt(data.rowSchema)),
  ),
  linkRows: kindOf(linkRowsKind, ({ data }, linked) => new LinkRows(linked.rowsAt(data.collection))),
};

export const rowsOfFunction = <F extends ValueMap>(
  collection: RowsExpression,
  { name, rows }: NamedFunction<F>,
): RowsOfFunction => new RowsOfFunction(collection, name, rows);

export const linkRows = (collection: RowsExpression): LinkRows => new LinkRows(collection);
