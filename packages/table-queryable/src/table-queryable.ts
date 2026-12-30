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
 * - must: nothing in the file says which store filled it either, and a table is noted to be filled of a collection by
 *   its name, which tells the roots and not when each blob arrived. So keep the file to stores over one file of blobs,
 *   and delete it while nothing has it open where that file is replaced by another or put back as it earlier was.
 * - must: the file is not encrypted and the rows hold what Secrets hold, so put the file where only a user who may
 *   read the store can read it.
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
