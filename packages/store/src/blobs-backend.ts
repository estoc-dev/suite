import type { Link } from "@estoc/object";
import {
  inTransactionOn,
  runOn,
  type Sql,
  type SqliteConnection,
  type SqliteDatabases,
  type SqliteValue,
  sql,
} from "./sqlite.ts";

/**
 * - why: no blob is deleted, so the first `blobCount` by rowid stay the same whatever is put after them.
 * - must: run it on the connection of the backend whose blobs it is to give.
 */
export const firstBlobs = (blobCount: number): Sql =>
  sql`SELECT link, rowid AS place FROM store.blobs ORDER BY rowid LIMIT ${blobCount}`;

/**
 * - why: the bytes of a blob are kept as given and not hashed here; the store hashes what it reads
 *   back, so a file that was damaged makes reading fail.
 * - must: what puts blobs in the file without a store, as what copies one file to another does, is
 *   trusted with the Records among them.
 * - must: join stores by writing bundles from one to another, not by copying their files; a file
 *   copied while it is open, as by a tool that syncs a folder, can come out damaged.
 * - must: the file is not encrypted, and the blobs hold Secrets, so put it where only its user can
 *   read it.
 */
export class BlobsBackend {
  readonly connection: SqliteConnection;

  constructor(databases: SqliteDatabases) {
    this.connection = databases.open();
    try {
      this.#run(sql`PRAGMA busy_timeout = 10000`);
      this.#run(sql`ATTACH DATABASE ${databases.blobsName} AS store`);
      if (databases.isBlobsReadOnly) {
        // why: SQLite reads a file at the first statement, so one without the blobs table is refused here and not at the first read.
        this.#run(sql`SELECT link, bytes FROM store.blobs LIMIT 0`);
      } else {
        // why: FULL, the default, leaves the journal's removal unsynced, so a write followed closely by a power loss can be rolled back.
        this.#run(sql`PRAGMA store.synchronous = EXTRA`);
        this.#run(sql`CREATE TABLE IF NOT EXISTS store.blobs (link TEXT PRIMARY KEY, bytes BLOB NOT NULL)`);
      }
    } catch (error) {
      this.connection.close();
      throw error;
    }
  }

  async get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    const [blob] = this.#run(sql`SELECT bytes FROM store.blobs WHERE link = ${link}`);
    return blob?.bytes as Uint8Array | undefined;
  }

  async has(link: Link<unknown>): Promise<boolean> {
    return this.#run(sql`SELECT 1 FROM store.blobs WHERE link = ${link}`).length > 0;
  }

  async hasAmongFirst(blobCount: number, link: Link<unknown>): Promise<boolean> {
    return this.#run(sql`SELECT 1 FROM (${firstBlobs(blobCount)}) WHERE link = ${link}`).length > 0;
  }

  /**
   * must: give each blob after the blobs it links to, but for those the file holds already. A
   * snapshot takes the blobs listed up to a blob to hold its closure, and nothing here checks that
   * they do.
   */
  async put(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<number> {
    return inTransactionOn(this.connection, () => {
      for (const [link, bytes] of blobs) this.#run(sql`INSERT OR IGNORE INTO store.blobs VALUES (${link}, ${bytes})`);
      // why: counted in the transaction that puts them, so the count is of the blobs held once these
      // were put, with none that another connection put since, and a count that fails leaves none put.
      return this.#blobCount();
    });
  }

  async blobCount(): Promise<number> {
    return this.#blobCount();
  }

  close(): void {
    this.connection.close();
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.connection, statement);
  }

  #blobCount(): number {
    const [counted] = this.#run(sql`SELECT count(*) AS blobCount FROM store.blobs`);
    return counted?.blobCount as number;
  }
}
