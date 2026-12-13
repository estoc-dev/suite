import {
  type EncodedObject,
  encodeObject,
  type LinkValue,
  type Schema,
  type SchemaObject,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { DeclaredRows, kindOfRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { LinkedObjects, linkTo } from "./linked-objects.ts";
import type { NamedFunction } from "./named-function.ts";
import { requireFieldIn, requireLinkAt } from "./row-fields.ts";

abstract class RowsOfLinks<D extends ValueMap & { readonly links: LinkValue<unknown> }> extends DeclaredRows<D> {
  readonly links: RowsExpression;

  constructor(object: EncodedObject<D>, linked: LinkedObjects) {
    super(object, linked);
    this.links = linked.rowsAt(object.data.links);
    requireLinkAt(this.links.rowSchema, "link");
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

const rowsOfSchemaKind = schema("Rows Of", { links: link(), rowSchema: link() });

class RowsOfSchema extends RowsOfLinks<DataOf<typeof rowsOfSchemaKind>> {
  readonly of = "rowsOf";
  readonly rowSchema: SchemaObject;

  constructor(object: EncodedObject<DataOf<typeof rowsOfSchemaKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.rowSchema = linked.schemaAt(object.data.rowSchema);
  }
}

const rowsOfFunctionKind = schema("Rows Of Function", { links: link(), name: string(), rowSchema: link() });

/**
 * why: holds the name and not the function, since a queryable keeps the rows of a blob under the name and
 * runs the function its `FunctionTable` holds under it.
 */
class RowsOfFunction extends RowsOfLinks<DataOf<typeof rowsOfFunctionKind>> {
  readonly of = "rowsOfFunction";
  readonly rowSchema: SchemaObject;

  constructor(object: EncodedObject<DataOf<typeof rowsOfFunctionKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.rowSchema = linked.schemaAt(object.data.rowSchema);
    requireFieldIn(this.rowSchema);
  }
}

export const heldObjectSchema = schema("Held Object", { schema: link<Schema>(), object: link() });

export type HeldObjectData = DataOf<typeof heldObjectSchema>;

const rowsOfObjectsKind = schema("Rows Of Objects", { links: link() });

class RowsOfObjects extends RowsOfLinks<DataOf<typeof rowsOfObjectsKind>> {
  readonly of = "rowsOfObjects";
  readonly rowSchema = heldObjectSchema;
}

export type { RowsOfFunction, RowsOfObjects, RowsOfSchema };

export const kindsOfRowsOfLinks = {
  rowsOf: kindOfRows(rowsOfSchemaKind, RowsOfSchema),
  rowsOfFunction: kindOfRows(rowsOfFunctionKind, RowsOfFunction),
  rowsOfObjects: kindOfRows(rowsOfObjectsKind, RowsOfObjects),
};

export function rowsOfSchema(links: RowsExpression, rowSchema: SchemaObject): RowsOfSchema {
  return new RowsOfSchema(
    encodeObject(rowsOfSchemaKind, { links: linkTo(links.object), rowSchema: linkTo(rowSchema) }),
    new LinkedObjects([links], [], [rowSchema]),
  );
}

export function rowsOfFunction<F extends ValueMap>(
  links: RowsExpression,
  { name, rows }: NamedFunction<F>,
): RowsOfFunction {
  return new RowsOfFunction(
    encodeObject(rowsOfFunctionKind, { links: linkTo(links.object), name, rowSchema: linkTo(rows) }),
    new LinkedObjects([links], [], [rows]),
  );
}

export function rowsOfObjects(links: RowsExpression): RowsOfObjects {
  return new RowsOfObjects(
    encodeObject(rowsOfObjectsKind, { links: linkTo(links.object) }),
    new LinkedObjects([links]),
  );
}
