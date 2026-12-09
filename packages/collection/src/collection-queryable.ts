import type { EncodedObject, Link, ValueMap } from "@estoc/object";
import { type Queryable, type Rows, requireFields } from "@estoc/query";
import type { Snapshot, SqliteStore, Store } from "@estoc/store";
import type { SqliteDatabase, Stretch } from "@estoc/store/sqlite";
import { Collection, expressionOf, heldBlobs } from "./collection.ts";
import { readMembers } from "./collection-object.ts";
import { FunctionTable } from "./mapping.ts";
import { OutcomesBackend } from "./outcomes-backend.ts";
import { type HeldMembersQuery, Source } from "./source.ts";

/**
 * why: it carries its store and stands for none, so a blob is written, or read outside a snapshot, in
 * one place, and a caller is handed either a store or this.
 */
export interface CollectionQueryable extends Queryable {
  readonly store: Store;
  heldCollection(link: Link<unknown>): Promise<Collection>;
  collectionOf(snapshot: Snapshot): Collection;
}

class CollectionQueryableOf implements CollectionQueryable {
  readonly store: Store;
  readonly #backend: OutcomesBackend;
  readonly #functions: FunctionTable;

  constructor(store: SqliteStore, functions: FunctionTable = new FunctionTable([]), database?: SqliteDatabase) {
    this.store = store;
    this.#backend = new OutcomesBackend(store.connection, database);
    this.#functions = functions;
  }

  async heldCollection(link: Link<unknown>): Promise<Collection> {
    const source = this.#sourceOf({ of: "listed", links: await readMembers(this.store, link) });
    return new Collection(expressionOf(heldBlobs), source);
  }

  collectionOf(snapshot: Snapshot): Collection {
    return new Collection(expressionOf(heldBlobs), this.#sourceAt(snapshot));
  }

  async rowsOf<F extends ValueMap, N extends keyof F & string>(
    snapshot: Snapshot,
    { expression }: Rows<F>,
    by: readonly N[],
    stretch?: Stretch,
  ): Promise<EncodedObject<F>[]> {
    requireFields(expression.rowSchema, by);
    return this.#sourceAt(snapshot).objectsInOrder(expression, by, stretch);
  }

  async rowCountOf<F extends ValueMap>(snapshot: Snapshot, { expression }: Rows<F>): Promise<number> {
    return this.#sourceAt(snapshot).memberCountOf(expression);
  }

  #sourceAt(snapshot: Snapshot): Source {
    if (!snapshot.isOf(this.store))
      throw new Error("the snapshot is of another store than the one this queryable reads");
    return this.#sourceOf({ of: "blobs", blobCount: snapshot.blobCount });
  }

  #sourceOf(blobs: HeldMembersQuery): Source {
    return new Source(blobs, this.store, this.#backend, this.#functions);
  }
}

/**
 * - why: given its store and makes none, since a snapshot is of one store, and what else queries the same
 *   blobs is built on that store to read the same snapshot.
 * - why: the outcomes kept in `database` are not tied to one file of blobs; what a mapping gives of a blob
 *   depends on the blob and its closure alone, so several of these may keep to the same file, each on a
 *   store of its own.
 * - must: give `database` a file of its own, apart from that of any blobs.
 * - must: what reads an outcome kept there takes it as what the mapping gave, with nothing to check it
 *   against, so the file of the outcomes is trusted as that of the blobs is.
 * - must: nothing in the file of the outcomes says which code gave it. Where a mapping comes to give
 *   something else under the same definition, as after a change to what the package does with a blob
 *   or to a function given under a name, or where the package comes to keep an outcome otherwise,
 *   delete the file while nothing has it open; what finds no outcome there reads the blob again.
 * - must: the file is not encrypted, and the rows kept may hold what was taken out of Secrets, so put
 *   it where only its user can read it.
 */
export const CollectionQueryable: new (
  store: SqliteStore,
  functions?: FunctionTable,
  database?: SqliteDatabase,
) => CollectionQueryable = CollectionQueryableOf;
