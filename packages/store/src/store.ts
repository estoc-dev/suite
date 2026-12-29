import { type Closed, Collection, readClosedCollection } from "@estoc/collection";
import { type Blob, DecodedObject, type Link, readBlob, readObject, Scope, TaggedObject } from "@estoc/object";
import { type Batch, readUnheldBlobs } from "./batch.ts";
import type { BlobsBackend } from "./blobs-backend.ts";
import type { Sql, SqliteConnection } from "./sqlite.ts";

/**
 * why: a revision and not the links, since an object is put with the blobs it links to or after them, and none
 * is deleted, so the blobs held at a revision stay the same whatever is written after, and hold the closure of
 * each object among them.
 */
export interface Snapshot extends Closed<Collection<TaggedObject>> {
  readonly revision: number;
  readBlob(link: Link<unknown>): Promise<Blob>;
  readObject(link: Link<unknown>): Promise<TaggedObject>;
}

/**
 * - must: holding a blob says that it came in, and not whose it is, so what reads the blobs
 *   themselves reads a stranger's among them, and a root is only what a batch gave.
 * - must: a store keeps no rule about who reads what. Packages are given readings of it, which read the
 *   whole of it, Secrets as well, so what shows a part of it to an app, or sends a closure to another
 *   party, leaves out or refuses what is not to go there.
 * - must: `commit` keeps any root that it is given, so a store is no boundary between the programs that
 *   share it.
 * - must: there is no transaction that reads and then writes. Two devices that each find something
 *   missing will both write it, so write what has to come out as one so that every device writes the
 *   same object, with the same link.
 */
export interface Store {
  get(link: Link<unknown>): Promise<Blob | undefined>;
  commit(batch: Batch): Promise<number>;
  snapshot(): Promise<Snapshot>;
  /**
   * must: put through this store what is to end a wait. A batch that another connection puts into the same file
   * ends none, until this store commits.
   */
  readHeadOtherThan(name: Link<unknown>, signal: AbortSignal): Promise<Snapshot>;
  snapshotAt(revision: number): Promise<Snapshot>;
  snapshotNamed(name: Link<unknown>): Promise<Snapshot | undefined>;
}

/** why: apart from `Store`, so that what only reads and writes blobs is handed no connection to run statements on. */
export interface SqliteStore extends Store {
  readonly connection: SqliteConnection;
  /**
   * must: give a statement that selects each `revision` and the `name` of the collection that the store is at it,
   * which the caller runs on `connection`.
   */
  readonly collections: Sql;
  /**
   * must: give a statement that selects the `link`, the `bytes` and the `revision` of each blob held at
   * `revision`, which the caller runs on `connection`.
   */
  blobsAtRevision(revision: number): Sql;
  /**
   * must: give a statement that selects the `link` of each root at `revision` and the `revision` that made it
   * one, which the caller runs on `connection`.
   */
  rootsAtRevision(revision: number): Sql;
}

class StoreSnapshot implements Snapshot {
  readonly revision: number;
  readonly scope = new Scope((link) => this.get(link));
  readonly #store: Store;
  readonly #backend: BlobsBackend;

  constructor(store: Store, revision: number, backend: BlobsBackend) {
    this.#store = store;
    this.revision = revision;
    this.#backend = backend;
  }

  readName(): Promise<Link<unknown>> {
    return this.#backend.readNameAtRevision(this.revision);
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    const blob = (await this.#backend.hasAtRevision(this.revision, link)) ? await this.#store.get(link) : undefined;
    return blob instanceof DecodedObject ? new TaggedObject(blob, this.scope) : blob;
  }

  async readBlob(link: Link<unknown>): Promise<Blob> {
    return readBlob(link, this.scope);
  }

  async readObject(link: Link<unknown>): Promise<TaggedObject> {
    return readObject(link, this.scope);
  }

  async readRoots(): Promise<Collection<TaggedObject>> {
    const links = await this.#backend.readRootsAtRevision(this.revision);
    return new Collection(await Array.fromAsync(links, (link) => this.readObject(link)));
  }

  async readBlobs(): Promise<Collection<Blob>> {
    return (await readClosedCollection(await this.readRoots())).readBlobs();
  }
}

// why: a listener that is added once the signal has aborted is not called, so that is asked first.
async function settledUnlessAborted(promise: Promise<void>, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const abort = Promise.withResolvers<never>();
  const fail = () => abort.reject(signal.reason);
  signal.addEventListener("abort", fail);
  try {
    await Promise.race([promise, abort.promise]);
  } finally {
    signal.removeEventListener("abort", fail);
  }
}

export class StoreOf implements SqliteStore {
  readonly connection: SqliteConnection;
  readonly collections: Sql;
  readonly #backend: BlobsBackend;
  readonly #scope: Scope;
  #nextCommit = Promise.withResolvers<void>();

  constructor(backend: BlobsBackend) {
    this.#backend = backend;
    this.#scope = new Scope((link) => backend.get(link));
    this.connection = backend.connection;
    this.collections = backend.collections;
  }

  get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.#scope.get(link);
  }

  async commit(batch: Batch): Promise<number> {
    const roots = Array.from(batch.roots);
    const unheldBlobs = await readUnheldBlobs(roots, (link) => this.#backend.has(link));
    const revision = await this.#backend.put(
      roots.map(({ link }) => link),
      unheldBlobs,
    );
    const commit = this.#nextCommit;
    this.#nextCommit = Promise.withResolvers();
    commit.resolve();
    return revision;
  }

  blobsAtRevision(revision: number): Sql {
    return this.#backend.blobsAtRevision(revision);
  }

  rootsAtRevision(revision: number): Sql {
    return this.#backend.rootsAtRevision(revision);
  }

  async snapshot(): Promise<Snapshot> {
    return this.#snapshotHeldAt(await this.#backend.revision());
  }

  async readHeadOtherThan(name: Link<unknown>, signal: AbortSignal): Promise<Snapshot> {
    for (;;) {
      // why: taken before the head is read, so a commit between that read and the wait ends the wait. Each commit
      // ends it and the name is read again, since a commit that adds no root leaves the name.
      const { promise: nextCommit } = this.#nextCommit;
      const head = await this.snapshot();
      if ((await head.readName()) !== name) return head;
      await settledUnlessAborted(nextCommit, signal);
    }
  }

  async snapshotAt(revision: number): Promise<Snapshot> {
    if (!Number.isInteger(revision) || revision < 0)
      throw new Error(`a snapshot is at a revision, which ${revision} is not`);
    const latestRevision = await this.#backend.revision();
    if (revision > latestRevision)
      throw new Error(`the store is at revision ${latestRevision}, and has no revision ${revision}`);
    return this.#snapshotHeldAt(revision);
  }

  async snapshotNamed(name: Link<unknown>): Promise<Snapshot | undefined> {
    const revision = await this.#backend.readRevisionNamed(name);
    return revision === undefined ? undefined : this.#snapshotHeldAt(revision);
  }

  #snapshotHeldAt(revision: number): Snapshot {
    return new StoreSnapshot(this, revision, this.#backend);
  }
}

export const Store: new (backend: BlobsBackend) => SqliteStore = StoreOf;
