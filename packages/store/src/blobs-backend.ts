import { computeCollectionName } from "@estoc/collection";
import { type Blob, decodeBlob, type Link } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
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

const latestRevision = sql`SELECT max(revision) AS revision FROM collections`;
const nextRevision = sql`SELECT 1 + max(revision) FROM collections`;

/**
 * - must: join stores by writing bundles from one to another, not by copying their files; a file
 *   copied while it is open, as by a tool that syncs a folder, can come out damaged.
 * - must: the file is not encrypted, and the blobs hold Secrets, so put it where only its user can
 *   read it.
 * - must: put through this backend what is to end a wait for its next put, as that of a store asked for a head
 *   other than the one named. What another connection puts into the file ends none, until this backend puts.
 */
export class BlobsBackend {
  /** why: what queries the blobs attaches a database of its own to their connection, so that a statement reads both. */
  readonly connection: SqliteConnection;
  readonly collections = sql`SELECT name, revision FROM collections`;
  #nextPut = Promise.withResolvers<void>();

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
          revision INTEGER NOT NULL
        )`);
      this.#run(sql`CREATE INDEX IF NOT EXISTS blobsByRevision ON blobs (revision)`);
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS roots (
          link TEXT PRIMARY KEY,
          revision INTEGER NOT NULL
        )`);
      this.#run(sql`CREATE INDEX IF NOT EXISTS rootsByRevision ON roots (revision)`);
      // why: `at` may be left out, as the collection of no roots is there before any put, at no time.
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS collections (
          revision INTEGER PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          at INTEGER
        )`);
      this.#run(sql`INSERT OR IGNORE INTO collections (revision, name) VALUES (0, ${computeCollectionName([])})`);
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

  arrivalsAtRevision(revision: number): Sql {
    return sql`
      SELECT blobs.link, collections.at, blobs.revision
      FROM blobs JOIN collections ON collections.revision = blobs.revision
      WHERE blobs.revision <= ${revision}`;
  }

  async readArrivalsAtRevision(revision: number): Promise<Map<Link<unknown>, UnixMilliseconds>> {
    return new Map(
      this.#run(this.arrivalsAtRevision(revision)).map(({ link, at }) => [readLink(link), readNumber(at)]),
    );
  }

  async readRootsAtRevision(revision: number): Promise<Link<unknown>[]> {
    return this.#run(this.rootsAtRevision(revision)).map(({ link }) => readLink(link));
  }

  async readNameAtRevision(revision: number): Promise<Link<unknown>> {
    const [collectionRow] = this.#run(sql`SELECT name FROM (${this.collections}) WHERE revision = ${revision}`);
    return readLink(collectionRow?.name);
  }

  async readRevisionNamed(name: Link<unknown>): Promise<number | undefined> {
    const [collectionRow] = this.#run(sql`SELECT revision FROM (${this.collections}) WHERE name = ${name}`);
    return collectionRow && readNumber(collectionRow.revision);
  }

  /**
   * must: give as roots the links of objects, and as blobs ones of their closures alone, among them each that
   * the file lacks. A snapshot takes the blobs put by its revision to hold the closure of each object among
   * them, and only a root that the file lacks makes a revision, so a blob put under none is held at no
   * revision.
   */
  async put(roots: Iterable<Link<unknown>>, blobs: Iterable<Blob>, at: UnixMilliseconds): Promise<void> {
    runInTransactionOn(this.connection, this.#sqlPutting(roots, blobs, at));
    const put = this.#nextPut;
    this.#nextPut = Promise.withResolvers();
    put.resolve();
  }

  get nextPut(): Promise<void> {
    return this.#nextPut.promise;
  }

  async revision(): Promise<number> {
    const [latest] = this.#run(latestRevision);
    return readNumber(latest?.revision);
  }

  close(): void {
    this.connection.close();
  }

  *#sqlPutting(roots: Iterable<Link<unknown>>, blobs: Iterable<Blob>, at: UnixMilliseconds): Iterable<Sql> {
    // why: a transaction that starts by reading may be refused as it comes to write, and a put of no blob and no root
    // would start by reading the roots.
    yield sql`DELETE FROM collections WHERE false`;
    for (const { link, bytes } of blobs)
      yield sql`INSERT OR IGNORE INTO blobs (link, bytes, revision) VALUES (${link}, ${bytes}, (${nextRevision}))`;
    for (const link of roots)
      yield sql`INSERT OR IGNORE INTO roots (link, revision) VALUES (${link}, (${nextRevision}))`;
    // why: named in the transaction that puts the roots, so the name is of every root held then, those that another
    // connection put since the commit began among them.
    const name = computeCollectionName(this.#run(sql`SELECT link FROM roots`).map(({ link }) => readLink(link)));
    // why: a name that is there already is that of the latest collection, as roots are only added.
    // why: the time kept is later than that of the collection before, whatever the clock gave, so the times alone
    // tell which of two blobs this file held first, and those put together hold one time.
    yield sql`
      INSERT OR IGNORE INTO collections (revision, name, at)
      SELECT (${nextRevision}), ${name}, max(${at}, coalesce(1 + max(at), ${at})) FROM collections`;
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.connection, statement);
  }
}
