import type { Blob, Link, TaggedObject } from "@estoc/object";
import { type Batch, RefusedBatch, type Snapshot, type SqliteStore, type Store } from "@estoc/store";
import type { SqliteConnection } from "@estoc/store/sqlite";
import { isRecord } from "./record.ts";

class RecordSnapshot implements Snapshot {
  readonly revision: number;
  readonly #snapshot: Snapshot;
  readonly #store: RecordStore;

  constructor(snapshot: Snapshot, store: RecordStore) {
    this.revision = snapshot.revision;
    this.#snapshot = snapshot;
    this.#store = store;
  }

  isOf(store: Store): boolean {
    return store === this.#store;
  }

  get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.#snapshot.get(link);
  }

  readBlob(link: Link<unknown>): Promise<Blob> {
    return this.#snapshot.readBlob(link);
  }

  readObject(link: Link<unknown>): Promise<TaggedObject> {
    return this.#snapshot.readObject(link);
  }

  async readUnheldBlobs(root: TaggedObject): Promise<Blob[]> {
    const unheldBlobs = await this.#snapshot.readUnheldBlobs(root);
    for (const blob of unheldBlobs)
      if (isRecord(blob) && blob.link !== root.link)
        throw new RefusedBatch(`${blob.link} is a Record, which is given only as a root`);
    return unheldBlobs;
  }
}

/**
 * must: commit to the store given here through this alone, for every Record that it holds to be a root. What is
 * committed to that store itself is not read here.
 */
export class RecordStore implements SqliteStore {
  readonly connection: SqliteConnection;
  readonly #store: SqliteStore;

  constructor(store: SqliteStore) {
    this.connection = store.connection;
    this.#store = store;
  }

  get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.#store.get(link);
  }

  async commit(batch: Batch): Promise<number> {
    const roots = Array.from(batch.roots);
    // why: asked of a snapshot ahead of the commit and not within it. A store deletes no blob, so what the
    // commit finds unheld was unheld at the snapshot, and is read here.
    const snapshot = await this.snapshot();
    for (const root of roots) await snapshot.readUnheldBlobs(root);
    return this.#store.commit({ roots });
  }

  async snapshot(): Promise<Snapshot> {
    return new RecordSnapshot(await this.#store.snapshot(), this);
  }

  async snapshotAt(revision: number): Promise<Snapshot> {
    return new RecordSnapshot(await this.#store.snapshotAt(revision), this);
  }
}
