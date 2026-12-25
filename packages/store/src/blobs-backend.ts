import { type Blob, decodeBlob, type Link } from "@estoc/object";
import {
  readBytes,
  readNumber,
  runInTransactionOn,
  runOn,
  type Sql,
  type SqliteConnection,
  type SqliteDatabase,
  type SqliteValue,
  sql,
} from "./sqlite.ts";

/** must: run it on the connection of the backend whose blobs it is to give. */
export const blobsAtRevision = (revision: number): Sql =>
  sql`SELECT link, revision FROM blobs WHERE revision <= ${revision}`;

/** must: run it on the connection of the backend whose roots it is to give. */
export const rootsAtRevision = (revision: number): Sql =>
  sql`SELECT link, revision FROM roots WHERE revision <= ${revision}`;

const latestRevision = sql`SELECT coalesce(max(revision), 0) AS revision FROM revisions`;

function* sqlPutting(blobs: Iterable<Blob>, roots: Iterable<Link<unknown>>): Iterable<Sql> {
  for (const { link, bytes } of blobs) yield sql`INSERT OR IGNORE INTO blobs (link, bytes) VALUES (${link}, ${bytes})`;
  for (const link of roots) yield sql`INSERT OR IGNORE INTO roots (link) VALUES (${link})`;
  // why: a revision is made once all of them are in, and kept in a table of its own, so that the blobs and the
  // roots of one put are numbered alike. The latest is not read ahead of them either, as a transaction that starts
  // by reading may be refused as it comes to write.
  yield sql`
    INSERT INTO revisions (revision) SELECT 1 + (${latestRevision})
    WHERE EXISTS (SELECT 1 FROM blobs WHERE revision IS NULL) OR EXISTS (SELECT 1 FROM roots WHERE revision IS NULL)`;
  yield sql`UPDATE blobs SET revision = (${latestRevision}) WHERE revision IS NULL`;
  yield sql`UPDATE roots SET revision = (${latestRevision}) WHERE revision IS NULL`;
  // why: read in the transaction that puts them, so it is of no blob that another connection put since, and the
  // statement reading it, where it fails, leaves none put.
  yield latestRevision;
}

/**
 * - must: what puts blobs and roots in the file without a store, as what copies one file to another does,
 *   is trusted with which of them are roots.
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
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS blobs (
          link TEXT PRIMARY KEY,
          bytes BLOB NOT NULL,
          revision INTEGER
        )`);
      this.#run(sql`CREATE INDEX IF NOT EXISTS blobsByRevision ON blobs (revision)`);
      this.#run(sql`CREATE TABLE IF NOT EXISTS roots (link TEXT PRIMARY KEY, revision INTEGER)`);
      this.#run(sql`CREATE TABLE IF NOT EXISTS revisions (revision INTEGER PRIMARY KEY)`);
    } catch (error) {
      this.connection.close();
      throw error;
    }
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    const [blobRow] = this.#run(sql`SELECT bytes FROM blobs WHERE link = ${link}`);
    return blobRow && decodeBlob(readBytes(blobRow.bytes));
  }

  async has(link: Link<unknown>): Promise<boolean> {
    return this.#run(sql`SELECT 1 FROM blobs WHERE link = ${link}`).length > 0;
  }

  async hasAtRevision(revision: number, link: Link<unknown>): Promise<boolean> {
    return this.#run(sql`SELECT 1 FROM (${blobsAtRevision(revision)}) WHERE link = ${link}`).length > 0;
  }

  /**
   * - must: give with each object the blobs it links to, but for those the file holds already. A
   *   snapshot takes the blobs put by its revision to hold the closure of each object among them, and
   *   nothing here checks that they do.
   * - must: give as a root the link of a blob that is given with it or that the file holds.
   */
  async put(blobs: Iterable<Blob>, roots: Iterable<Link<unknown>> = []): Promise<number> {
    const [latest] = runInTransactionOn(this.connection, sqlPutting(blobs, roots));
    return readNumber(latest?.revision);
  }

  async revision(): Promise<number> {
    const [latest] = this.#run(latestRevision);
    return readNumber(latest?.revision);
  }

  close(): void {
    this.connection.close();
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.connection, statement);
  }
}
