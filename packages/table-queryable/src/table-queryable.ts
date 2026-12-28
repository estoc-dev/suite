import { type Closed, Collection } from "@estoc/collection";
import type { Blob } from "@estoc/object";
import { Bound, FunctionTable, type InputReads, type Queryable, requireFunctionsHeld } from "@estoc/query";
import type { SqliteStore, Store } from "@estoc/store";
import type { SqliteDatabase } from "@estoc/store/sqlite";
import { requireReadOfTables } from "./query-node.ts";
import { TablesBackend } from "./tables-backend.ts";

/**
 * - must: keep the store readable while reading a bound query or following links from any object it returns.
 * - must: which objects a table holds and of which collection the table is filled are taken from the file and checked
 *   against nothing, so the file of the tables is trusted as that of the blobs is.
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

  readsOf(input: Closed<Collection<Blob>>): InputReads {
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
        });
      },
    };
  }
}
