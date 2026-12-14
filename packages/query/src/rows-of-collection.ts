import { encodeObject, type LinkValue, type SchemaObject, type TypedObject, type ValueMap } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { type LinkData, linkSchema } from "./blob-rows.ts";
import { type Blobs, type MemberOf, Rows } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";
import { kindOf, type LinkedValue, linkTo } from "./linked-objects.ts";
import { type Members, rowMembersOf } from "./members.ts";
import type { NamedFunction } from "./named-function.ts";
import { requireFieldIn } from "./row-fields.ts";

abstract class RowsOfCollection<
  D extends ValueMap & { readonly collection: LinkValue<unknown> },
> extends DeclaredRows<D> {
  readonly collection: Blobs;

  constructor(collection: Blobs) {
    super();
    this.collection = collection;
  }

  get collectionDependencies(): readonly Blobs[] {
    return [this.collection];
  }

  rowsLinkedAt(_field: string): Blobs | undefined {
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
  readonly name: string;
  readonly rowSchema: SchemaObject;
  readonly members: Members;
  readonly object: TypedObject<DataOf<typeof rowsOfFunctionKind>>;

  constructor(collection: Blobs, name: string, rowSchema: SchemaObject) {
    requireFieldIn(rowSchema);
    super(collection);
    this.name = name;
    this.rowSchema = rowSchema;
    this.members = rowMembersOf(rowSchema);
    this.object = encodeObject(rowsOfFunctionKind, {
      collection: linkTo(collection.expression.object),
      name,
      rowSchema: linkTo(rowSchema),
    });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.collection.expression, this.rowSchema];
  }
}

const linkRowsKind = schema("Link Rows", { collection: link() });

/** why: a row for each member, so that a collection of members that hold no fields is ordered and joined by the link. */
class LinkRows extends RowsOfCollection<DataOf<typeof linkRowsKind>> {
  readonly of = "linkRows";
  readonly members = rowMembersOf(linkSchema);
  readonly object: TypedObject<DataOf<typeof linkRowsKind>>;

  constructor(collection: Blobs) {
    super(collection);
    this.object = encodeObject(linkRowsKind, { collection: linkTo(collection.expression.object) });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.collection.expression];
  }

  override rowsLinkedAt(field: string): Blobs | undefined {
    return field === "link" ? this.collection : undefined;
  }
}

export type { LinkRows, RowsOfFunction };

export const kindsOfRowsOfCollection = {
  rowsOfFunction: kindOf(
    rowsOfFunctionKind,
    ({ data }, linked) =>
      new Rows(new RowsOfFunction(linked.collectionAt(data.collection), data.name, linked.schemaAt(data.rowSchema))),
  ),
  linkRows: kindOf(linkRowsKind, ({ data }, linked) => new Rows(new LinkRows(linked.collectionAt(data.collection)))),
};

export const rowsOfFunction = <G extends ValueMap>(collection: Blobs, { name, rows }: NamedFunction<G>): Rows<G> =>
  new Rows(new RowsOfFunction(collection, name, rows));

export const linkRows = <C extends Blobs>(collection: C): Rows<LinkData<MemberOf<C>>> =>
  new Rows(new LinkRows(collection));
