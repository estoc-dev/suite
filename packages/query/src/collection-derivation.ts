import type { SchemaObject } from "@estoc/object";
import type { Blobs, Rows } from "./collection.ts";
import { Derivation } from "./derivation.ts";
import type { Grouping } from "./groups.ts";
import type { RowsOrderedBy } from "./ordering.ts";

export abstract class CollectionDerivation<O extends SchemaObject = SchemaObject> extends Derivation<O> {
  abstract collectionLinkedAt(field: string): Blobs | undefined;

  /**
   * - must: a kind gives each collection that gives a row linked to under `field` which no store need hold,
   *   as what reads such a row reads it of these, and nothing holds them to what a queryable gives.
   * - why: apart from `collectionLinkedAt`, which tells the one collection whose fields are held beside the
   *   link, and tells none where the rows linked to are told without those.
   */
  abstract collectionsGivingRowsLinkedAt(field: string): readonly Rows<SchemaObject>[];

  /**
   * must: a kind whose members are those of other collections, and may be told as blobs or objects, gives
   * the collections that give those of them which no store need hold. Rows are given by their own collection.
   */
  get collectionsGivingMembers(): readonly Rows<SchemaObject>[] {
    return [];
  }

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

  constructor(rows: Rows<S>, dependencies: readonly (Blobs | Grouping)[] = [rows], groupsRead?: readonly Grouping[]) {
    super(dependencies, groupsRead);
    this.rows = rows;
  }

  collectionLinkedAt(field: string): Blobs | undefined {
    return this.rows.query.collectionLinkedAt(field);
  }

  collectionsGivingRowsLinkedAt(field: string): readonly Rows<SchemaObject>[] {
    return this.rows.query.collectionsGivingRowsLinkedAt(field);
  }

  override get rowsKeptOf(): Rows<S> {
    return this.rows;
  }

  override get ordering(): RowsOrderedBy | undefined {
    return this.rows.query.ordering;
  }
}
