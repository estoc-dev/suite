import { type Blob, blobAt, Closure, type Link, readBlob, TaggedObject } from "@estoc/object";
import { type Batch, joinedReader, readBlobsToPut, readUnheldBlobs } from "./batch.ts";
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
  get(link: Link<unknown>): Promise<Blob | undefined>;
  closure(link: Link<unknown>): Promise<Closure<TaggedObject>>;
  readObject(link: Link<unknown>): Promise<TaggedObject>;
  readReceivedObject(link: Link<unknown>, blobs: Iterable<Blob>): Promise<TaggedObject>;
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
  get(link: Link<unknown>): Promise<Blob | undefined>;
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

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    return (await this.#backend.hasAtRevision(this.revision, link)) ? this.#store.get(link) : undefined;
  }

  closure(link: Link<unknown>): Promise<Closure<TaggedObject>> {
    return Closure.readFrom(this, link);
  }

  async readObject(link: Link<unknown>): Promise<TaggedObject> {
    return new TaggedObject(await readBlob(this, link), this);
  }

  async readReceivedObject(link: Link<unknown>, blobs: Iterable<Blob>): Promise<TaggedObject> {
    const receivedBlobs = new Map(Array.from(blobs, (blob) => [blob.link, blob]));
    await readUnheldBlobs([link], receivedBlobs, (target) => this.#backend.hasAtRevision(this.revision, target));
    const reader = joinedReader(receivedBlobs, this);
    return new TaggedObject(await readBlob(reader, link), reader);
  }
}

export class StoreOf implements SqliteStore {
  readonly connection: SqliteConnection;
  readonly #backend: BlobsBackend;

  constructor(backend: BlobsBackend) {
    this.#backend = backend;
    this.connection = backend.connection;
  }

  get(link: Link<unknown>): Promise<Blob | undefined> {
    return blobAt(this.#backend, link);
  }

  async commit(batch: Batch): Promise<number> {
    return this.#backend.put(await readBlobsToPut(batch, (link) => this.#backend.has(link)));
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
