import { type Closed, Collection } from "@estoc/collection";
import type { Blob } from "@estoc/object";
import { Bound, type InputReads, type Queryable } from "@estoc/query";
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

  constructor(store: SqliteStore, database: SqliteDatabase) {
    this.store = store;
    this.#backend = new TablesBackend(store, database);
  }

  readsOf(input: Closed<Collection<Blob>>): InputReads {
    return {
      bind: (query) => {
        requireReadOfTables(query);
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
