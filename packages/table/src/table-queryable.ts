import {
  Blob,
  DataObject,
  type Link,
  ObjectValue,
  objectFormat,
  type Reader,
  type SchemaObject,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { FunctionTable, type Queryable, type Rows, type SnapshotReads } from "@estoc/query";
import type { Snapshot, SqliteStore, Store } from "@estoc/store";
import type { SqliteDatabase } from "@estoc/store/sqlite";
import { TablesBackend } from "./tables-backend.ts";

/**
 * - why: given its store and makes none, since a snapshot is of one store, and what else queries the same
 *   blobs is built on that store to read the same snapshot.
 * - why: a table is made and filled as it is read, up to the snapshot read, so a write to the store
 *   does nothing here, and no table is set up before it is read.
 * - must: give `database` a file of its own that no queryable of another store fills, since a row says
 *   which blob of its store it came of.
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

  constructor(store: SqliteStore, functions: FunctionTable = new FunctionTable([]), database?: SqliteDatabase) {
    this.store = store;
    this.#backend = new TablesBackend(store, functions, database);
  }

  readsAt(snapshot: Snapshot): SnapshotReads {
    if (!snapshot.isOf(this.store))
      throw new Error("the snapshot is of another store than the one this queryable reads");
    return {
      rowsOf: (rows) => this.#rowsAt(snapshot, rows),
      rowCountOf: (rows) => this.#backend.rowCountOf(rows, snapshot),
    };
  }

  /**
   * why: a row reads its schema, which no store need hold, and of the snapshot what its fields link to. A link to
   * a row given of others leads to no blob of the snapshot, so that row is found missing where the link is read.
   */
  async #rowsAt<F extends SchemaObject>(snapshot: Snapshot, rowsRead: Rows<F>): Promise<DataObject<F>[]> {
    const { rowSchema } = rowsRead;
    const schemaBlobs = new Map<Link<unknown>, Blob>([rowSchema, schemaRoot].map((blob) => [blob.link, blob]));
    const linkedBlobs: Reader = { get: (link) => schemaBlobs.get(link) ?? snapshot.get(link) };
    const rows = await this.#backend.rowsOf(rowsRead, snapshot);
    return rows.map(({ source, data }) => {
      const blob = new Blob(objectFormat.encode(new ObjectValue(rowSchema.link, data)));
      if (blob.link !== source) throw new Error(`the row kept under ${source} is another object`);
      return new DataObject(new TaggedObject(blob, linkedBlobs), rowSchema);
    });
  }
}
