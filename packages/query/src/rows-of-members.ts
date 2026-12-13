import { encodeObject, type LinkValue, type SchemaObject, type TypedObject, type ValueMap } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { type LinkData, linkSchema } from "./blob-rows.ts";
import { type Blobs, type MemberOf, Rows, rowsOfSharedSchema } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";
import { kindOf, LinkedObjects, linkTo, linkToCollection } from "./linked-objects.ts";
import type { NamedFunction } from "./named-function.ts";
import { requireFieldIn } from "./row-fields.ts";

abstract class RowsOfMembers<
  D extends ValueMap & { readonly collection: LinkValue<unknown> },
  C extends Blobs,
> extends DeclaredRows<D> {
  readonly collection: C;

  constructor(object: TypedObject<D>, linked: LinkedObjects, collection: C) {
    super(object, linked);
    this.collection = collection;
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
class RowsOfFunction<F extends ValueMap = ValueMap> extends RowsOfMembers<DataOf<typeof rowsOfFunctionKind>, Blobs> {
  readonly of = "rowsOfFunction";
  readonly given: Rows<F>;

  constructor(collection: Blobs, name: string, rowSchema: SchemaObject<F>) {
    super(
      encodeObject(rowsOfFunctionKind, {
        collection: linkToCollection(collection),
        name,
        rowSchema: linkTo(rowSchema),
      }),
      new LinkedObjects([collection], [], [rowSchema]),
      collection,
    );
    requireFieldIn(rowSchema);
    this.given = new Rows(this, rowSchema);
  }
}

const linkRowsKind = schema("Link Rows", { collection: link() });

/** why: a row for each member, so that a collection of members that hold no fields is ordered and joined by the link. */
class LinkRows<C extends Blobs = Blobs> extends RowsOfMembers<DataOf<typeof linkRowsKind>, C> {
  readonly of = "linkRows";
  readonly given = rowsOfSharedSchema<LinkData<MemberOf<C>>>(this, linkSchema);

  constructor(collection: C) {
    super(
      encodeObject(linkRowsKind, { collection: linkToCollection(collection) }),
      new LinkedObjects([collection]),
      collection,
    );
  }

  override rowsLinkedAt(field: string): Blobs | undefined {
    return field === "link" ? this.collection : undefined;
  }
}

export type { LinkRows, RowsOfFunction };

export const kindsOfRowsOfMembers = {
  rowsOfFunction: kindOf(
    rowsOfFunctionKind,
    ({ data }, linked) =>
      new RowsOfFunction(linked.collectionAt(data.collection), data.name, linked.schemaAt(data.rowSchema)),
  ),
  linkRows: kindOf(linkRowsKind, ({ data }, linked) => new LinkRows(linked.collectionAt(data.collection))),
};

export const rowsOfFunction = <F extends ValueMap>(
  collection: Blobs,
  { name, rows }: NamedFunction<F>,
): RowsOfFunction<F> => new RowsOfFunction(collection, name, rows);

export const linkRows = <C extends Blobs>(collection: C): LinkRows<C> => new LinkRows(collection);
