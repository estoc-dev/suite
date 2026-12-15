import { type Blob, blobAt, Closure, type Link, type TaggedObject } from "@estoc/object";
import { type Batch, blobsReachedFrom, hashedBatchWith, hashedBlobs, recordsOf } from "./batch.ts";
import type { BlobsBackend } from "./blobs-backend.ts";
import type { SqliteConnection } from "./sqlite.ts";

/**
 * why: a revision and not the links, since an object is put with the blobs it links to or after them, and none
 * is deleted, so the blobs held at a revision stay the same whatever is written after, and hold the closure of
 * each object among them.
 */
export interface Snapshot {
  readonly revision: number;
  isOf(store: Store): boolean;
  get<T>(link: Link<T>): Promise<Blob<T> | undefined>;
  get(link: Link<unknown>): Promise<Blob<unknown> | undefined>;
  closure(link: Link<unknown>): Promise<Closure<TaggedObject>>;
}

/**
 * - must: holding a blob says that it came in, and not whose it is, so what reads the blobs
 *   themselves reads a stranger's among them. A statement is the store's own where a Record links to
 *   it; one of the same schema that came in a bundle records nothing.
 * - must: a store keeps no rule about who reads what. Packages are given readings of it, which read the
 *   whole of it, Secrets and Records as well, so what shows a part of it to an app, or sends a
 *   closure to another party, leaves out or refuses what is not to go there.
 * - must: Records are not signed, and `commit` records any statement, so it is no boundary between
 *   the programs that share a store. A program records what it composed itself, and puts an object
 *   that came from elsewhere inside a statement of its own; the store does not enforce it.
 * - must: there is no transaction that reads and then writes. Two devices that each find something
 *   missing will both write it, so write what has to come out as one so that every device writes the
 *   same object, with the same link.
 */
export interface Store {
  get<T>(link: Link<T>): Promise<Blob<T> | undefined>;
  get(link: Link<unknown>): Promise<Blob<unknown> | undefined>;
  commit(batch: Batch): Promise<number>;
  closure(link: Link<unknown>): Promise<Closure<TaggedObject>>;
  snapshot(): Promise<Snapshot>;
  snapshotAt(revision: number): Promise<Snapshot>;
}

/** why: apart from `Store`, so that what only reads and writes blobs is handed no connection to run statements on. */
export interface SqliteStore extends Store {
  readonly connection: SqliteConnection;
}

class StoreSnapshot implements Snapshot {
  readonly revision: number;
  readonly #store: Store;
  readonly #backend: BlobsBackend;

  constructor(store: Store, revision: number, backend: BlobsBackend) {
    this.#store = store;
    this.revision = revision;
    this.#backend = backend;
  }

  isOf(store: Store): boolean {
    return store === this.#store;
  }

  get<T>(link: Link<T>): Promise<Blob<T> | undefined>;
  get(link: Link<unknown>): Promise<Blob<unknown> | undefined>;
  async get(link: Link<unknown>): Promise<Blob<unknown> | undefined> {
    return (await this.#backend.hasAtRevision(this.revision, link)) ? this.#store.get(link) : undefined;
  }

  closure(link: Link<unknown>): Promise<Closure<TaggedObject>> {
    return Closure.readFrom(this, link);
  }
}

export class StoreOf implements SqliteStore {
  readonly connection: SqliteConnection;
  readonly #backend: BlobsBackend;

  constructor(backend: BlobsBackend) {
    this.#backend = backend;
    this.connection = backend.connection;
  }

  get<T>(link: Link<T>): Promise<Blob<T> | undefined>;
  get(link: Link<unknown>): Promise<Blob<unknown> | undefined>;
  get(link: Link<unknown>): Promise<Blob<unknown> | undefined> {
    return blobAt(this.#backend, link);
  }

  async commit({ roots = [], statements = [], blobs }: Batch): Promise<number> {
    const givenBlobs = hashedBlobs(blobs);
    const hashedBatch = hashedBatchWith(recordsOf(statements, givenBlobs), givenBlobs);
    return this.#backend.put(
      await blobsReachedFrom([...roots, ...hashedBatch.records], hashedBatch.blobs, this.#backend),
    );
  }

  closure(link: Link<unknown>): Promise<Closure<TaggedObject>> {
    return Closure.readFrom(this, link);
  }

  async snapshot(): Promise<Snapshot> {
    return new StoreSnapshot(this, await this.#backend.revision(), this.#backend);
  }

  async snapshotAt(revision: number): Promise<Snapshot> {
    if (!Number.isInteger(revision) || revision < 0)
      throw new Error(`a snapshot is at a revision, which ${revision} is not`);
    const latestRevision = await this.#backend.revision();
    if (revision > latestRevision)
      throw new Error(`the store is at revision ${latestRevision}, and has no revision ${revision}`);
    return new StoreSnapshot(this, revision, this.#backend);
  }
}

export const Store: new (backend: BlobsBackend) => SqliteStore = StoreOf;
