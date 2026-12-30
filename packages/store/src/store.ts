import { type Closed, Collection, type Continuation, readClosedCollection } from "@estoc/collection";
import { type Blob, DecodedObject, type Link, readBlob, readObject, Scope, TaggedObject } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import { type Batch, readUnheldBlobs } from "./batch.ts";
import type { BlobsBackend } from "./blobs-backend.ts";
import type { Sql, SqliteConnection } from "./sqlite.ts";

export interface Snapshot extends Closed<Collection<TaggedObject>> {
  readBlob(link: Link<unknown>): Promise<Blob>;
  readObject(link: Link<unknown>): Promise<TaggedObject>;
  /**
   * must: an implementation tells one time for each batch that brought a blob into the store, later than that of
   * each batch before it, and gives each blob of the snapshot the time of the batch that first brought it, the same
   * in each later snapshot.
   */
  readArrivals(): Promise<ReadonlyMap<Link<unknown>, UnixMilliseconds>>;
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
export interface Store extends Continuation<Snapshot> {
  get(link: Link<unknown>): Promise<Blob | undefined>;
  commit(batch: Batch): Promise<void>;
  snapshotNamed(name: Link<unknown>): Promise<Snapshot | undefined>;
}

export interface SqliteSnapshot extends Snapshot {
  readonly revision: number;
}

/** why: apart from `Store`, so that what only reads and writes blobs is handed no connection to run statements on. */
export interface SqliteStore extends Store {
  snapshotNamed(name: Link<unknown>): Promise<SqliteSnapshot | undefined>;
  /**
   * why: asked of the object and not of its name, as a collection of the same roots that another gave is not at a
   * revision of this store, and tells arrivals of its own.
   */
  hasGiven(closed: Closed<Collection<Blob>>): closed is SqliteSnapshot;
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
  /**
   * must: give a statement that selects, for each blob held at `revision`, its `link`, the time `at` that a snapshot
   * gives as its arrival and the `revision` that first held it, which the caller runs on `connection`.
   */
  arrivalsAtRevision(revision: number): Sql;
}

/**
 * why: held by a revision and not by the links, since an object is put with the blobs it links to or after them,
 * and none is deleted, so the blobs held at a revision stay the same whatever is written after, and hold the
 * closure of each object among them.
 */
class StoreSnapshot implements SqliteSnapshot {
  readonly scope = new Scope((link) => this.get(link));
  readonly revision: number;
  readonly #store: Store;
  readonly #backend: BlobsBackend;

  constructor(store: Store, revision: number, backend: BlobsBackend) {
    this.#store = store;
    this.revision = revision;
    this.#backend = backend;
  }

  static isGivenBy(store: Store, closed: Closed<Collection<Blob>>): closed is StoreSnapshot {
    return closed instanceof StoreSnapshot && closed.#store === store;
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

  readArrivals(): Promise<ReadonlyMap<Link<unknown>, UnixMilliseconds>> {
    return this.#backend.readArrivalsAtRevision(this.revision);
  }
}

async function waitForPutOrAbort(nextPut: Promise<void>, signal: AbortSignal): Promise<void> {
  const abort = Promise.withResolvers<never>();
  const fail = () => abort.reject(signal.reason);
  signal.addEventListener("abort", fail);
  try {
    await Promise.race([nextPut, abort.promise]);
  } finally {
    signal.removeEventListener("abort", fail);
  }
}

export class StoreOf implements SqliteStore {
  readonly connection: SqliteConnection;
  readonly collections: Sql;
  readonly #backend: BlobsBackend;
  readonly #scope: Scope;

  constructor(backend: BlobsBackend) {
    this.#backend = backend;
    this.#scope = new Scope((link) => backend.get(link));
    this.connection = backend.connection;
    this.collections = backend.collections;
  }

  get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.#scope.get(link);
  }

  async commit(batch: Batch): Promise<void> {
    const roots = Array.from(batch.roots);
    const unheldBlobs = await readUnheldBlobs(roots, (link) => this.#backend.has(link));
    await this.#backend.put(
      roots.map(({ link }) => link),
      unheldBlobs,
      batch.at,
    );
  }

  blobsAtRevision(revision: number): Sql {
    return this.#backend.blobsAtRevision(revision);
  }

  rootsAtRevision(revision: number): Sql {
    return this.#backend.rootsAtRevision(revision);
  }

  arrivalsAtRevision(revision: number): Sql {
    return this.#backend.arrivalsAtRevision(revision);
  }

  async readHead(): Promise<Snapshot> {
    return this.#snapshotHeldAt(await this.#backend.revision());
  }

  async readHeadOtherThan(name: Link<unknown>, signal: AbortSignal): Promise<Snapshot> {
    for (;;) {
      // why: taken before the head is read, so a put between that read and the wait ends the wait. Each put ends
      // it and the name is read again, since a put that adds no root leaves the name.
      const { nextPut } = this.#backend;
      const head = await this.readHead();
      const headName = await head.readName();
      // why: asked once the head is read and in the step that gives it or starts to listen, so a head read since
      // the signal aborted is not given, and no listener is added to a signal that will not call it.
      signal.throwIfAborted();
      if (headName !== name) return head;
      await waitForPutOrAbort(nextPut, signal);
    }
  }

  async snapshotNamed(name: Link<unknown>): Promise<SqliteSnapshot | undefined> {
    const revision = await this.#backend.readRevisionNamed(name);
    return revision === undefined ? undefined : this.#snapshotHeldAt(revision);
  }

  hasGiven(closed: Closed<Collection<Blob>>): closed is SqliteSnapshot {
    return StoreSnapshot.isGivenBy(this, closed);
  }

  #snapshotHeldAt(revision: number): SqliteSnapshot {
    return new StoreSnapshot(this, revision, this.#backend);
  }
}

export const Store: new (backend: BlobsBackend) => SqliteStore = StoreOf;
