import { type DataObject, encodeObject, type LinkItem, type SchemaObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { type LinkRowSchema, linkSchema } from "./blob-rows.ts";
import { type Blobs, type MemberOf, Rows } from "./collection.ts";
import { collectionAt, schemaAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import { collectionsGivingClosuresOf, collectionsGivingMembersOf } from "./collections-giving-rows.ts";
import { linkTo } from "./links.ts";
import type { NamedFunction } from "./named-function.ts";
import { requireFieldIn } from "./row-fields.ts";

abstract class RowsOfCollection<
  O extends SchemaObject<{ readonly title: string; readonly fields: { readonly collection: LinkItem } }>,
> extends CollectionDerivation<O> {
  readonly collection: Blobs;

  constructor(collection: Blobs) {
    super([collection]);
    this.collection = collection;
  }

  collectionLinkedAt(_field: string): Blobs | undefined {
    return undefined;
  }
}

/**
 * why: holds the name and not the function, since a queryable keeps the rows of a blob under the name and
 * runs the function its `FunctionTable` holds under it.
 */
class RowsOfFunction extends RowsOfCollection<typeof RowsOfFunction.schema> {
  static readonly schema = schema("Rows Of Function", { collection: link(), name: string(), rowSchema: link() });

  static async read(object: RowsOfFunction["object"]): Promise<Rows<SchemaObject>> {
    const { data } = object;
    const rowSchema = await schemaAt(object, data.rowSchema.link);
    return new Rows(
      new RowsOfFunction(await collectionAt(object, data.collection.link), data.name, rowSchema),
      rowSchema,
    );
  }

  readonly of = "rowsOfFunction";
  readonly name: string;
  readonly rowSchema: SchemaObject;
  readonly object: DataObject<typeof RowsOfFunction.schema>;

  constructor(collection: Blobs, name: string, rowSchema: SchemaObject) {
    requireFieldIn(rowSchema);
    super(collection);
    this.name = name;
    this.rowSchema = rowSchema;
    this.object = encodeObject(RowsOfFunction.schema, {
      collection: linkTo(collection.query.object),
      name,
      rowSchema: linkTo(rowSchema),
    });
  }

  /** why: a function gives rows that link into the closure of the member it is run on, under any field. */
  collectionsGivingRowsLinkedAt(_field: string): readonly Rows<SchemaObject>[] {
    return collectionsGivingClosuresOf(collectionsGivingMembersOf(this.collection));
  }
}

/** why: a row for each member, so that a collection of members that hold no fields is ordered and joined by the link. */
class LinkRows extends RowsOfCollection<typeof LinkRows.schema> {
  static readonly schema = schema("Link Rows", { collection: link() });

  static async read(object: LinkRows["object"]): Promise<Rows<LinkRowSchema>> {
    const { data } = object;
    return new Rows(new LinkRows(await collectionAt(object, data.collection.link)), linkSchema());
  }

  readonly of = "linkRows";
  readonly object: DataObject<typeof LinkRows.schema>;

  constructor(collection: Blobs) {
    super(collection);
    this.object = encodeObject(LinkRows.schema, { collection: linkTo(collection.query.object) });
  }

  override collectionLinkedAt(field: string): Blobs | undefined {
    return field === "link" ? this.collection : undefined;
  }

  collectionsGivingRowsLinkedAt(field: string): readonly Rows<SchemaObject>[] {
    return field === "link" ? collectionsGivingMembersOf(this.collection) : [];
  }
}

export { LinkRows, RowsOfFunction };

export const rowsOfFunction = <T extends SchemaObject>(collection: Blobs, { name, rows }: NamedFunction<T>): Rows<T> =>
  new Rows(new RowsOfFunction(collection, name, rows), rows);

export const linkRows = <C extends Blobs>(collection: C): Rows<LinkRowSchema<MemberOf<C>>> =>
  new Rows(new LinkRows(collection), linkSchema<MemberOf<C>>());
