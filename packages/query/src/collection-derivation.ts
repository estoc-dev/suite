import type { SchemaObject } from "@estoc/object";
import type { Blobs, Rows } from "./collection.ts";
import { Derivation } from "./derivation.ts";
import type { Grouping } from "./groups.ts";
import type { MemberType } from "./member-type.ts";
import type { RowsOrderedBy } from "./ordering.ts";

export abstract class CollectionDerivation<O extends SchemaObject = SchemaObject> extends Derivation<O> {
  abstract readonly memberType: MemberType;

  /**
   * why: tells the collection that the rows were made of a step before, whose members they link to under `field`,
   * so a table finds there the fields it may hold beside the link, while `memberType` tells what each link leads
   * to, link after link, and of no collection.
   */
  abstract collectionLinkedAt(field: string): Blobs | undefined;

  get rowsKeptOf(): Rows<SchemaObject> | undefined {
    return undefined;
  }

  /**
   * why: told by the kind of the rows and not by the rows `row` links to, as the rows unnested of an array
   * link to a row under `row` and hold an index, which is the place of an item in that array alone.
   */
  get ordering(): RowsOrderedBy | undefined {
    return undefined;
  }
}

export abstract class KeptRows<O extends SchemaObject, S extends SchemaObject> extends CollectionDerivation<O> {
  readonly rows: Rows<S>;
  readonly memberType: MemberType;

  constructor(rows: Rows<S>, dependencies: readonly (Blobs | Grouping)[] = [rows], groupsRead?: readonly Grouping[]) {
    super(dependencies, groupsRead);
    this.rows = rows;
    this.memberType = rows.query.memberType;
  }

  collectionLinkedAt(field: string): Blobs | undefined {
    return this.rows.query.collectionLinkedAt(field);
  }

  override get rowsKeptOf(): Rows<S> {
    return this.rows;
  }

  override get ordering(): RowsOrderedBy | undefined {
    return this.rows.query.ordering;
  }
}
