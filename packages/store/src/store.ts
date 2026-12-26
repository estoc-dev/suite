import { type Closed, Collection } from "@estoc/collection";
import {
  type Blob,
  blobAt,
  type DataObject,
  DecodedObject,
  encodeObject,
  type Link,
  Reference,
  readObject,
  TaggedObject,
} from "@estoc/object";
import { integer, link, schema } from "@estoc/schema";
import { type Batch, readUnheldBlobs } from "./batch.ts";
import type { BlobsBackend } from "./blobs-backend.ts";
import type { Sql, SqliteConnection } from "./sqlite.ts";

export const committedRootSchema = schema("Committed Root", { root: link<TaggedObject>(), revision: integer() });

/**
 * - why: a revision and not the links, since an object is put with the blobs it links to or after them, and none
 *   is deleted, so the blobs held at a revision stay the same whatever is written after, and hold the closure of
 *   each object among them.
 * - why: its roots are rows and not the objects that were committed, as a row tells the revision that made an
 *   object a root, which the object does not. The rows and their schema are made as they are read and are not put
 *   in the store, so the blobs of a snapshot are those beside the blobs held at its revision.
 */
export interface Snapshot extends Closed<Collection<DataObject<typeof committedRootSchema>>> {
  readonly revision: number;
  isOf(store: Store): boolean;
  readBlob(link: Link<unknown>): Promise<Blob>;
  readObject(link: Link<unknown>): Promise<TaggedObject>;
  readUnheldBlobs(root: TaggedObject): Promise<Blob[]>;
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
  snapshotAt(revision: number): Promise<Snapshot>;
}

/** why: apart from `Store`, so that what only reads and writes blobs is handed no connection to run statements on. */
export interface SqliteStore extends Store {
  readonly connection: SqliteConnection;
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
    const heldBlob = (await this.#isHolding(link)) ? await this.#store.get(link) : undefined;
    if (heldBlob !== undefined) return this.#tagBlob(heldBlob);
    return (await this.#readBlobsBesideStore()).find((blob) => blob.link === link);
  }

  async readBlob(link: Link<unknown>): Promise<Blob> {
    return new Reference(link, this).read();
  }

  async readObject(link: Link<unknown>): Promise<TaggedObject> {
    return readObject(new Reference(link, this));
  }

  readUnheldBlobs(root: TaggedObject): Promise<Blob[]> {
    return readUnheldBlobs([root], (link) => this.#isHolding(link));
  }

  async readRoots(): Promise<Collection<DataObject<typeof committedRootSchema>>> {
    const roots = await this.#backend.readRootsAtRevision(this.revision);
    return new Collection(
      await Promise.all(
        roots.map(async ({ link, revision }) =>
          encodeObject(committedRootSchema, { root: Reference.fromBlob(await this.readObject(link)), revision }),
        ),
      ),
    );
  }

  async readBlobs(): Promise<Collection<Blob>> {
    const heldBlobs = await this.#backend.readBlobsAtRevision(this.revision);
    return new Collection([...heldBlobs.map((blob) => this.#tagBlob(blob)), ...(await this.#readBlobsBesideStore())]);
  }

  #isHolding(link: Link<unknown>): Promise<boolean> {
    return this.#backend.hasAtRevision(this.revision, link);
  }

  #tagBlob(blob: Blob): Blob {
    return blob instanceof DecodedObject ? new TaggedObject(blob, this) : blob;
  }

  async #readBlobsBesideStore(): Promise<Blob[]> {
    const { members } = await this.readRoots();
    return readUnheldBlobs(members.values(), (link) => this.#isHolding(link));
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
    const roots = Array.from(batch.roots);
    const unheldBlobs = await readUnheldBlobs(roots, (link) => this.#backend.has(link));
    return this.#backend.put(
      roots.map(({ link }) => link),
      unheldBlobs,
    );
  }

  blobsAtRevision(revision: number): Sql {
    return this.#backend.blobsAtRevision(revision);
  }

  rootsAtRevision(revision: number): Sql {
    return this.#backend.rootsAtRevision(revision);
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
