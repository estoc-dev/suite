import { Blob, type Link } from "@estoc/object";
import { OutdatedSnapshot } from "./batch.ts";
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

const latestRevision = sql`SELECT coalesce(max(revision), 0) AS revision FROM blobs`;

function* sqlPutting(blobs: Iterable<Blob>): Iterable<Sql> {
  for (const { link, bytes } of blobs) yield sql`INSERT OR IGNORE INTO blobs (link, bytes) VALUES (${link}, ${bytes})`;
  // why: numbered once all of them are in, as the first one numbered makes its revision the latest. The latest is
  // not read ahead of them either, as a transaction that starts by reading may be refused as it comes to write.
  yield sql`UPDATE blobs SET revision = 1 + (${latestRevision}) WHERE revision IS NULL`;
  // why: read in the transaction that puts them, so it is of no blob that another connection put since, and the
  // statement reading it, where it fails, leaves none put.
  yield latestRevision;
}

/**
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
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS blobs (
          link TEXT PRIMARY KEY,
          bytes BLOB NOT NULL,
          revision INTEGER
        )`);
      this.#run(sql`CREATE INDEX IF NOT EXISTS blobsByRevision ON blobs (revision)`);
    } catch (error) {
      this.connection.close();
      throw error;
    }
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    const [blobRow] = this.#run(sql`SELECT bytes FROM blobs WHERE link = ${link}`);
    return blobRow && new Blob(readBytes(blobRow.bytes));
  }

  async has(link: Link<unknown>): Promise<boolean> {
    return this.#run(sql`SELECT 1 FROM blobs WHERE link = ${link}`).length > 0;
  }

  async hasAtRevision(revision: number, link: Link<unknown>): Promise<boolean> {
    return this.#run(sql`SELECT 1 FROM (${blobsAtRevision(revision)}) WHERE link = ${link}`).length > 0;
  }

  /**
   * must: give with each object the blobs it links to, but for those the file holds already. A
   * snapshot takes the blobs put by its revision to hold the closure of each object among them, and
   * nothing here checks that they do.
   */
  async put(blobs: Iterable<Blob>, revisionRead?: number): Promise<number> {
    const statements = revisionRead === undefined ? sqlPutting(blobs) : this.#sqlPuttingAfter(revisionRead, blobs);
    const [latest] = runInTransactionOn(this.connection, statements);
    return readNumber(latest?.revision);
  }

  async revision(): Promise<number> {
    const [latest] = this.#run(latestRevision);
    return readNumber(latest?.revision);
  }

  close(): void {
    this.connection.close();
  }

  /**
   * why: the transaction starts by writing, as one that starts by reading may be refused as it comes to write. Once
   * it writes, no other connection puts blobs until it ends, so the revision read is the one the blobs come after.
   */
  *#sqlPuttingAfter(revision: number, blobs: Iterable<Blob>): Iterable<Sql> {
    yield sql`DELETE FROM blobs WHERE false`;
    const [latest] = this.#run(latestRevision);
    const current = readNumber(latest?.revision);
    if (current !== revision)
      throw new OutdatedSnapshot(`the store took blobs since revision ${revision}, and is at ${current}`);
    yield* sqlPutting(blobs);
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.connection, statement);
  }
}
