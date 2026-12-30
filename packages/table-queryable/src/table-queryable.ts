import { Collection } from "@estoc/collection";
import {
  Bound,
  FunctionTable,
  type InputReads,
  type Queryable,
  type QueryInput,
  requireFunctionsHeld,
} from "@estoc/query";
import type { SqliteStore, Store } from "@estoc/store";
import type { SqliteDatabase } from "@estoc/store/sqlite";
import { requireReadOfTables } from "./query-node.ts";
import { TablesBackend } from "./tables-backend.ts";

/**
 * - must: the rows of a table, and the collection that it is noted to be filled of, are taken as the file has them, so
 *   the file of the tables is trusted as that of the blobs is.
 * - must: nothing in the file says which code filled it. Where the package comes to keep a table
 *   otherwise under the same definition, delete the file while nothing has it open; a table that is
 *   not found there is filled again.
 * - must: the file is not encrypted, the rows hold what Secrets hold, and a table may keep rows of each store that
 *   filled it, so put the file where only a user who may read all of those stores can read it.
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

  /**
   * must: give an input named as a head of the store only where it tells the arrivals that the store tells of that
   * head, as a snapshot of the store does. Such an input is read as that head, and its own arrivals are not asked.
   */
  readsOf(input: QueryInput): InputReads {
    return {
      bind: (query) => {
        requireReadOfTables(query);
        requireFunctionsHeld(query, this.#functions);
        const reads = this.#backend.readsOf(input, query);
        return new Bound(query, {
          readRoots: async () => {
            const { members } = await reads.readMembers();
            return new Collection(members.map((member) => query.memberType.parseMember(member)));
          },
          readRootCount: () => reads.readMemberCount(),
          readArrivals: () => input.readArrivals(),
        });
      },
    };
  }
}
