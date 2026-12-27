import { type DataObject, encodeObject, type LinkItem, type SchemaObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { type LinkRowSchema, linkSchema } from "./blob-rows.ts";
import { CollectionNode } from "./collection-node.ts";
import { type MemberType, RowType, rowType } from "./member-type.ts";
import type { NamedFunction } from "./named-function.ts";
import { type MemberOf, type Query, RowQuery } from "./queries.ts";
import { readLinkedQuery, readLinkedSchema } from "./read-query.ts";
import { requireFieldIn } from "./row-fields.ts";

abstract class RowsOfCollection<
  O extends SchemaObject<{ readonly title: string; readonly fields: { readonly collection: LinkItem } }>,
> extends CollectionNode<O> {
  readonly collection: Query;

  constructor(collection: Query) {
    super([collection]);
    this.collection = collection;
  }

  collectionLinkedAt(_field: string): Query | undefined {
    return undefined;
  }
}

/**
 * why: holds the name and not the function, since a queryable keeps the rows of a blob under the name and
 * runs the function its `FunctionTable` holds under it.
 */
class RowsOfFunction extends RowsOfCollection<typeof RowsOfFunction.schema> {
  static readonly schema = schema("Rows Of Function", { collection: link(), name: string(), rowSchema: link() });

  static async read(object: RowsOfFunction["object"]): Promise<RowQuery<SchemaObject>> {
    const { data } = object;
    const rowSchema = await readLinkedSchema(object, data.rowSchema);
    return new RowQuery(
      new RowsOfFunction(await readLinkedQuery(object, data.collection), data.name, rowSchema),
      rowSchema,
    );
  }

  readonly of = "rowsOfFunction";
  readonly name: string;
  readonly rowSchema: SchemaObject;
  readonly memberType: MemberType;
  readonly object: DataObject<typeof RowsOfFunction.schema>;

  constructor(collection: Query, name: string, rowSchema: SchemaObject) {
    requireFieldIn(rowSchema);
    super(collection);
    this.name = name;
    this.rowSchema = rowSchema;
    this.memberType = rowType(rowSchema);
    this.object = encodeObject(RowsOfFunction.schema, {
      collection: collection.node.object,
      name,
      rowSchema,
    });
  }
}

/** why: a row for each member, so that a collection of members that hold no fields is ordered and joined by the link. */
class LinkRows extends RowsOfCollection<typeof LinkRows.schema> {
  static readonly schema = schema("Link Rows", { collection: link() });

  static async read(object: LinkRows["object"]): Promise<RowQuery<LinkRowSchema>> {
    const { data } = object;
    return new RowQuery(new LinkRows(await readLinkedQuery(object, data.collection)), linkSchema());
  }

  readonly of = "linkRows";
  readonly memberType: MemberType;
  readonly object: DataObject<typeof LinkRows.schema>;

  constructor(collection: Query) {
    super(collection);
    this.memberType = new RowType(linkSchema(), [["link", collection.node.memberType]]);
    this.object = encodeObject(LinkRows.schema, { collection: collection.node.object });
  }

  override collectionLinkedAt(field: string): Query | undefined {
    return field === "link" ? this.collection : undefined;
  }
}

export { LinkRows, RowsOfFunction };

export const rowsOfFunction = <T extends SchemaObject>(
  collection: Query,
  { name, rows }: NamedFunction<T>,
): RowQuery<T> => new RowQuery(new RowsOfFunction(collection, name, rows), rows);

export const linkRows = <C extends Query>(collection: C): RowQuery<LinkRowSchema<MemberOf<C>>> =>
  new RowQuery(new LinkRows(collection), linkSchema<MemberOf<C>>());
