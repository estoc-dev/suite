import { type Closed, Collection, readClosedCollection } from "@estoc/collection";
import { type Blob, checkObject, DataObject, type Link, MalformedObject, type SchemaObject } from "@estoc/object";
import { FunctionTable, type Queryable, type RowQuery, type SnapshotReads } from "@estoc/query";
import type { Snapshot, SqliteStore, Store } from "@estoc/store";
import type { SqliteDatabase } from "@estoc/store/sqlite";
import { TablesBackend } from "./tables-backend.ts";

/**
 * why: the blobs are read from the rows where they are asked for, and not as the rows are read, so that a blob that
 * one row links to and that is not read keeps no caller from the other rows.
 */
class ClosedRows<S extends SchemaObject> implements Closed<Collection<DataObject<S>>> {
  readonly #rows: Collection<DataObject<S>>;

  constructor(rows: Iterable<DataObject<S>>) {
    this.#rows = new Collection(rows);
  }

  async readRoots(): Promise<Collection<DataObject<S>>> {
    return this.#rows;
  }

  async readBlobs(): Promise<Collection<Blob>> {
    return (await readClosedCollection(this.#rows)).readBlobs();
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    return (await this.readBlobs()).members.get(link);
  }
}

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

  constructor(store: SqliteStore, database: SqliteDatabase, functions: FunctionTable = new FunctionTable([])) {
    this.store = store;
    this.#backend = new TablesBackend(store, database, functions);
  }

  readsAt(snapshot: Snapshot): SnapshotReads {
    if (!snapshot.isOf(this.store))
      throw new Error("the snapshot is of another store than the one this queryable reads");
    return {
      rowsOf: (rows) => this.#rowsAt(snapshot, rows),
      rowCountOf: (rows) => this.#backend.rowCountOf(rows, snapshot),
    };
  }

  async #rowsAt<F extends SchemaObject>(snapshot: Snapshot, rowsRead: RowQuery<F>): Promise<ClosedRows<F>> {
    const { members } = await this.#backend.membersOf(rowsRead, snapshot);
    return new ClosedRows(
      members.map((member) => {
        const object = checkObject(member);
        if (object instanceof MalformedObject) throw new Error(`${member.link} is not an object: ${object.reason}`);
        return new DataObject(object, rowsRead.rowSchema);
      }),
    );
  }
}
