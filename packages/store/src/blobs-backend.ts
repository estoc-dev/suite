import { Bytes, type Link } from "@estoc/object";
import {
  runInTransactionOn,
  runOn,
  type Sql,
  type SqliteConnection,
  type SqliteDatabase,
  type SqliteValue,
  sql,
} from "./sqlite.ts";

/**
 * - why: no blob is deleted, so the first `blobCount` by rowid stay the same whatever is put after them.
 * - must: run it on the connection of the backend whose blobs it is to give.
 */
export const firstBlobs = (blobCount: number): Sql =>
  sql`SELECT link, rowid AS place FROM blobs ORDER BY rowid LIMIT ${blobCount}`;

const countOfBlobs = sql`SELECT count(*) AS blobCount FROM blobs`;

function* sqlPutting(blobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>): Iterable<Sql> {
  for (const [link, { bytes }] of blobs) yield sql`INSERT OR IGNORE INTO blobs VALUES (${link}, ${bytes})`;
  // why: counted in the transaction that puts them, so the count is of the blobs held once these
  // were put, with none that another connection put since, and a count that fails leaves none put.
  yield countOfBlobs;
}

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
  /** why: what queries the blobs attaches a database of its own to their connection, so that a statement reads both. */
  readonly connection: SqliteConnection;

  constructor(database: SqliteDatabase) {
    this.connection = database.open();
    try {
      this.#run(sql`PRAGMA busy_timeout = 10000`);
      // why: FULL, the default, leaves the journal's removal unsynced, so a write followed closely by a power loss can be rolled back.
      this.#run(sql`PRAGMA main.synchronous = EXTRA`);
      this.#run(sql`CREATE TABLE IF NOT EXISTS blobs (link TEXT PRIMARY KEY, bytes BLOB NOT NULL)`);
    } catch (error) {
      this.connection.close();
      throw error;
    }
  }

  async get(link: Link<unknown>): Promise<Bytes<never> | undefined> {
    const [kept] = this.#run(sql`SELECT bytes FROM blobs WHERE link = ${link}`);
    return kept && new Bytes(kept.bytes as Uint8Array);
  }

  async has(link: Link<unknown>): Promise<boolean> {
    return this.#run(sql`SELECT 1 FROM blobs WHERE link = ${link}`).length > 0;
  }

  async hasAmongFirst(blobCount: number, link: Link<unknown>): Promise<boolean> {
    return this.#run(sql`SELECT 1 FROM (${firstBlobs(blobCount)}) WHERE link = ${link}`).length > 0;
  }

  /**
   * must: give each blob after the blobs it links to, but for those the file holds already. A
   * snapshot takes the blobs listed up to a blob to hold its closure, and nothing here checks that
   * they do.
   */
  async put(blobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>): Promise<number> {
    const [counted] = runInTransactionOn(this.connection, sqlPutting(blobs));
    return counted?.blobCount as number;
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
    const [counted] = this.#run(countOfBlobs);
    return counted?.blobCount as number;
  }
}
