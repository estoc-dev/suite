import { encodeObject, type LinkValue, type SchemaObject, type TypedObject, type ValueMap } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { linkSchema } from "./blob-rows.ts";
import { DeclaredRows, kindOfRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { LinkedObjects, linkTo } from "./linked-objects.ts";
import { type Members, membersTold, objectMembers, rowMembersOf } from "./members.ts";
import type { NamedFunction } from "./named-function.ts";
import { requireFieldIn } from "./row-fields.ts";

abstract class RowsOfLinks<D extends ValueMap & { readonly links: LinkValue<unknown> }> extends DeclaredRows<D> {
  readonly links: RowsExpression;

  constructor(object: TypedObject<D>, linked: LinkedObjects) {
    super(object, linked);
    this.links = linked.rowsAt(object.data.links);
  }

  rowsLinkedAt(_field: string): RowsExpression | undefined {
    return undefined;
  }
}

const rowsOfSchemaKind = schema("Rows Of", { links: link(), rowSchema: link() });

class RowsOfSchema extends RowsOfLinks<DataOf<typeof rowsOfSchemaKind>> {
  readonly of = "rowsOf";
  readonly rowSchema: SchemaObject;
  readonly members: Members;

  constructor(object: TypedObject<DataOf<typeof rowsOfSchemaKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.rowSchema = linked.schemaAt(object.data.rowSchema);
    this.members = rowMembersOf(this.rowSchema);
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
  readonly members: Members;

  constructor(object: TypedObject<DataOf<typeof rowsOfFunctionKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.rowSchema = linked.schemaAt(object.data.rowSchema);
    requireFieldIn(this.rowSchema);
    this.members = rowMembersOf(this.rowSchema);
  }
}

const objectsOfKind = schema("Objects Of", { links: link() });

class ObjectsOf extends RowsOfLinks<DataOf<typeof objectsOfKind>> {
  readonly of = "objectsOf";
  readonly members = objectMembers;
}

export const heldObjectSchema = schema("Held Object", { schema: link(), object: link() });

export type HeldObjectData = DataOf<typeof heldObjectSchema>;

const objectRowsKind = schema("Object Rows", { links: link() });

class ObjectRows extends RowsOfLinks<DataOf<typeof objectRowsKind>> {
  readonly of = "objectRows";
  readonly members = rowMembersOf(heldObjectSchema);

  constructor(object: TypedObject<DataOf<typeof objectRowsKind>>, linked: LinkedObjects) {
    super(object, linked);
    if (this.links.members.of === "blobs")
      throw new Error(
        `rows of ${heldObjectSchema.title} are given of objects, and these are ${membersTold(this.links.members)}`,
      );
  }
}

const linkRowsKind = schema("Link Rows", { links: link() });

/** why: a row for each member, so that a collection of members that hold no fields is ordered and joined by the link. */
class LinkRows extends RowsOfLinks<DataOf<typeof linkRowsKind>> {
  readonly of = "linkRows";
  readonly members = rowMembersOf(linkSchema);

  override rowsLinkedAt(field: string): RowsExpression | undefined {
    return field === "link" ? this.links : undefined;
  }
}

export type { LinkRows, ObjectRows, ObjectsOf, RowsOfFunction, RowsOfSchema };

export const kindsOfRowsOfLinks = {
  rowsOf: kindOfRows(rowsOfSchemaKind, RowsOfSchema),
  rowsOfFunction: kindOfRows(rowsOfFunctionKind, RowsOfFunction),
  objectsOf: kindOfRows(objectsOfKind, ObjectsOf),
  objectRows: kindOfRows(objectRowsKind, ObjectRows),
  linkRows: kindOfRows(linkRowsKind, LinkRows),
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

export function objectsOf(links: RowsExpression): ObjectsOf {
  return new ObjectsOf(encodeObject(objectsOfKind, { links: linkTo(links.object) }), new LinkedObjects([links]));
}

export function objectRows(links: RowsExpression): ObjectRows {
  return new ObjectRows(encodeObject(objectRowsKind, { links: linkTo(links.object) }), new LinkedObjects([links]));
}

export function linkRows(links: RowsExpression): LinkRows {
  return new LinkRows(encodeObject(linkRowsKind, { links: linkTo(links.object) }), new LinkedObjects([links]));
}
