import { type Blob, decodeBlob, type Link } from "@estoc/object";
import {
  readBytes,
  readLink,
  readNumber,
  runInTransactionOn,
  runOn,
  type Sql,
  type SqliteConnection,
  type SqliteDatabase,
  type SqliteValue,
  sql,
} from "./sqlite.ts";

export interface CommittedRoot {
  readonly link: Link<unknown>;
  readonly revision: number;
}

const latestRevision = sql`SELECT coalesce(max(revision), 0) AS revision FROM roots`;

function* sqlPutting(roots: Iterable<Link<unknown>>, blobs: Iterable<Blob>): Iterable<Sql> {
  for (const { link, bytes } of blobs) yield sql`INSERT OR IGNORE INTO blobs (link, bytes) VALUES (${link}, ${bytes})`;
  for (const link of roots) yield sql`INSERT OR IGNORE INTO roots (link) VALUES (${link})`;
  // why: numbered once all of them are in, and the blobs ahead of the roots, as the first root numbered makes
  // its revision the latest. The latest is not read ahead of them either, as a transaction that starts by
  // reading may be refused as it comes to write.
  yield sql`UPDATE blobs SET revision = 1 + (${latestRevision}) WHERE revision IS NULL`;
  yield sql`UPDATE roots SET revision = 1 + (${latestRevision}) WHERE revision IS NULL`;
  // why: read in the transaction that puts them, so it is of no root that another connection put since, and the
  // statement reading it, where it fails, leaves none put.
  yield latestRevision;
}

/**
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
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS roots (
          link TEXT PRIMARY KEY,
          revision INTEGER
        )`);
      this.#run(sql`CREATE INDEX IF NOT EXISTS rootsByRevision ON roots (revision)`);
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
    return this.#run(sql`SELECT 1 FROM (${this.blobsAtRevision(revision)}) WHERE link = ${link}`).length > 0;
  }

  blobsAtRevision(revision: number): Sql {
    return sql`SELECT link, bytes, revision FROM blobs WHERE revision <= ${revision}`;
  }

  rootsAtRevision(revision: number): Sql {
    return sql`SELECT link, revision FROM roots WHERE revision <= ${revision}`;
  }

  async readBlobsAtRevision(revision: number): Promise<Blob[]> {
    return this.#run(this.blobsAtRevision(revision)).map((blob) => decodeBlob(readBytes(blob.bytes)));
  }

  async readRootsAtRevision(revision: number): Promise<CommittedRoot[]> {
    return this.#run(this.rootsAtRevision(revision)).map((root) => ({
      link: readLink(root.link),
      revision: readNumber(root.revision),
    }));
  }

  /**
   * must: give as roots the links of objects, and as blobs ones of their closures alone, among them each that
   * the file lacks. A snapshot takes the blobs put by its revision to hold the closure of each object among
   * them, and only a root that the file lacks makes a revision, so a blob put under none is held at no
   * revision.
   */
  async put(roots: Iterable<Link<unknown>>, blobs: Iterable<Blob>): Promise<number> {
    const [latest] = runInTransactionOn(this.connection, sqlPutting(roots, blobs));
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
