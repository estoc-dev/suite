import {
  encodeObject,
  type LinkValue,
  type Reader,
  type SchemaObject,
  type TypedObject,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { type LinkData, linkSchema } from "./blob-rows.ts";
import { type Blobs, type MemberOf, Rows, rowsOfSharedSchema } from "./collection.ts";
import { collectionAt, schemaAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import { type LinkedValue, linkTo } from "./linked-values.ts";
import type { NamedFunction } from "./named-function.ts";
import { requireFieldIn } from "./row-fields.ts";

abstract class RowsOfCollection<
  D extends ValueMap & { readonly collection: LinkValue<unknown> },
> extends CollectionDerivation<D> {
  readonly collection: Blobs;

  constructor(collection: Blobs) {
    super();
    this.collection = collection;
  }

  get dependencies(): readonly Blobs[] {
    return [this.collection];
  }

  collectionLinkedAt(_field: string): Blobs | undefined {
    return undefined;
  }
}

/**
 * why: holds the name and not the function, since a queryable keeps the rows of a blob under the name and
 * runs the function its `FunctionTable` holds under it.
 */
class RowsOfFunction extends RowsOfCollection<DataOf<typeof RowsOfFunction.schema>> {
  static readonly schema = schema("Rows Of Function", { collection: link(), name: string(), rowSchema: link() });

  static async read({ data }: RowsOfFunction["object"], reader: Reader): Promise<Rows<ValueMap>> {
    const rowSchema = await schemaAt(reader, data.rowSchema.link);
    return new Rows(
      new RowsOfFunction(await collectionAt(reader, data.collection.link), data.name, rowSchema),
      rowSchema,
    );
  }

  readonly of = "rowsOfFunction";
  readonly name: string;
  readonly rowSchema: SchemaObject;
  readonly object: TypedObject<DataOf<typeof RowsOfFunction.schema>>;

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

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.collection.query, this.rowSchema];
  }
}

/** why: a row for each member, so that a collection of members that hold no fields is ordered and joined by the link. */
class LinkRows extends RowsOfCollection<DataOf<typeof LinkRows.schema>> {
  static readonly schema = schema("Link Rows", { collection: link() });

  static async read({ data }: LinkRows["object"], reader: Reader): Promise<Rows<LinkData>> {
    return rowsOfSharedSchema(new LinkRows(await collectionAt(reader, data.collection.link)), linkSchema);
  }

  readonly of = "linkRows";
  readonly object: TypedObject<DataOf<typeof LinkRows.schema>>;

  constructor(collection: Blobs) {
    super(collection);
    this.object = encodeObject(LinkRows.schema, { collection: linkTo(collection.query.object) });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.collection.query];
  }

  override collectionLinkedAt(field: string): Blobs | undefined {
    return field === "link" ? this.collection : undefined;
  }
}

export { LinkRows, RowsOfFunction };

export const rowsOfFunction = <G extends ValueMap>(collection: Blobs, { name, rows }: NamedFunction<G>): Rows<G> =>
  new Rows(new RowsOfFunction(collection, name, rows), rows);

export const linkRows = <C extends Blobs>(collection: C): Rows<LinkData<MemberOf<C>>> =>
  rowsOfSharedSchema(new LinkRows(collection), linkSchema);
