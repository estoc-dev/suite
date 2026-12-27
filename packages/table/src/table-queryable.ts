import { Collection } from "@estoc/collection";
import { Bound, FunctionTable, type Queryable, requireFunctionsHeld, type SnapshotReads } from "@estoc/query";
import type { Snapshot, SqliteStore, Store } from "@estoc/store";
import type { SqliteDatabase } from "@estoc/store/sqlite";
import { requireReadOfTables } from "./query-node.ts";
import { TablesBackend } from "./tables-backend.ts";

/**
 * - why: given its store and makes none, since a snapshot is of one store, and what else queries the same
 *   blobs is built on that store to read the same snapshot.
 * - must: keep the store readable for as long as the rows read of it are used, as their blobs are read from it
 *   where they are asked for.
 * - must: give `database` a file of its own that no queryable of another store fills, since the file tells up to
 *   which revision each table is filled and not of which store.
 * - must: which objects a table holds, the revision of each and how far the table is filled are taken
 *   from the file and checked against nothing, so the file of the tables is trusted as that of the blobs is.
 * - must: nothing in the file says which code filled it. Where the package comes to keep a table
 *   otherwise under the same definition, delete the file while nothing has it open; a table that is
 *   not found there is filled again.
 * - must: the file is not encrypted, and the rows hold what Secrets hold, so put it where only its
 *   user can read it.
 */
export class TableQueryable implements Queryable {
  readonly store: Store;
  readonly #backend: TablesBackend;
  readonly #functions: FunctionTable;

  constructor(store: SqliteStore, database: SqliteDatabase, functions: FunctionTable = new FunctionTable([])) {
    this.store = store;
    this.#functions = functions;
    this.#backend = new TablesBackend(store, database, functions);
  }

  readsAt(snapshot: Snapshot): SnapshotReads {
    if (!snapshot.isOf(this.store))
      throw new Error("the snapshot is of another store than the one this queryable reads");
    return {
      bind: (query) => {
        requireReadOfTables(query);
        requireFunctionsHeld(query, this.#functions);
        return new Bound(query, {
          readRoots: async () => {
            const { members } = await this.#backend.membersOf(query, snapshot);
            return new Collection(members.map((member) => query.memberType.parseMember(member)));
          },
          readRootCount: () => this.#backend.memberCountOf(query, snapshot),
        });
      },
    };
  }
}
