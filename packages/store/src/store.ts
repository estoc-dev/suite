import { type Bytes, type Link, linkOf } from "@estoc/object";
import { type Batch, closureIn, hashedBatchWith, hashedBlobs, leavesFirst, recordsOf } from "./batch.ts";
import type { BlobsBackend } from "./blobs-backend.ts";
import type { SqliteConnection } from "./sqlite.ts";

/**
 * why: a count and not the links, since a blob is put after the blobs it links to and none is deleted,
 * so the first so many stay the same whatever is written after, and hold the closure of each of them.
 */
export interface Snapshot {
  readonly blobCount: number;
  isOf(store: Store): boolean;
  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>>;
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
  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  commit(batch: Batch): Promise<number>;
  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>>;
  snapshot(): Promise<Snapshot>;
  snapshotAt(blobCount: number): Promise<Snapshot>;
}

/** why: apart from `Store`, so that what only reads and writes blobs is handed no connection to run statements on. */
export interface SqliteStore extends Store {
  readonly connection: SqliteConnection;
}

class SnapshotOfFirst implements Snapshot {
  readonly blobCount: number;
  readonly #store: Store;
  readonly #backend: BlobsBackend;

  constructor(store: Store, blobCount: number, backend: BlobsBackend) {
    this.#store = store;
    this.blobCount = blobCount;
    this.#backend = backend;
  }

  isOf(store: Store): boolean {
    return store === this.#store;
  }

  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  async get(link: Link<unknown>): Promise<Bytes<unknown> | undefined> {
    return (await this.#backend.hasAmongFirst(this.blobCount, link)) ? this.#store.get(link) : undefined;
  }

  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>> {
    return closureIn(this, link, "the snapshot");
  }
}

export class StoreOf implements SqliteStore {
  readonly connection: SqliteConnection;
  readonly #backend: BlobsBackend;

  constructor(backend: BlobsBackend) {
    this.#backend = backend;
    this.connection = backend.connection;
  }

  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  async get(link: Link<unknown>): Promise<Bytes<unknown> | undefined> {
    const bytes = await this.#backend.get(link);
    if (bytes !== undefined && linkOf(bytes) !== link) throw new Error(`the backend holds another blob under ${link}`);
    return bytes;
  }

  async commit({ roots = [], statements = [], blobs }: Batch): Promise<number> {
    const givenBlobs = hashedBlobs(blobs);
    const hashedBatch = hashedBatchWith(recordsOf(statements, givenBlobs), givenBlobs);
    // why: each Record goes after the closure of its statement, so the blobs listed up to a Record hold its statement whole.
    return this.#backend.put(await leavesFirst([...roots, ...hashedBatch.records], hashedBatch.blobs, this.#backend));
  }

  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>> {
    return closureIn(this, link);
  }

  async snapshot(): Promise<Snapshot> {
    return new SnapshotOfFirst(this, await this.#backend.blobCount(), this.#backend);
  }

  async snapshotAt(blobCount: number): Promise<Snapshot> {
    if (!Number.isInteger(blobCount) || blobCount < 0)
      throw new Error(`a snapshot is of a count of blobs, which ${blobCount} is not`);
    const heldCount = await this.#backend.blobCount();
    if (blobCount > heldCount)
      throw new Error(
        `a snapshot is of blobs that the store holds, and it holds ${heldCount}, fewer than ${blobCount}`,
      );
    return new SnapshotOfFirst(this, blobCount, this.#backend);
  }
}

export const Store: new (backend: BlobsBackend) => SqliteStore = StoreOf;
