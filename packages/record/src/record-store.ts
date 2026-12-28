import type { Collection } from "@estoc/collection";
import type { Blob, Link, Scope, TaggedObject } from "@estoc/object";
import { type Batch, RefusedBatch, type Snapshot, type SqliteStore } from "@estoc/store";
import type { Sql, SqliteConnection } from "@estoc/store/sqlite";
import { isRecord, recordOf } from "./record.ts";

class RecordSnapshot implements Snapshot {
  readonly revision: number;
  readonly scope: Scope;
  readonly #snapshot: Snapshot;

  constructor(snapshot: Snapshot) {
    this.revision = snapshot.revision;
    this.scope = snapshot.scope;
    this.#snapshot = snapshot;
  }

  readName(): Promise<Link<unknown>> {
    return this.#snapshot.readName();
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
    const record = unheldBlobs.find(isRecord);
    if (record !== undefined)
      throw new RefusedBatch(`${record.link} is a Record, which the store makes of a root and is not given`);
    return unheldBlobs;
  }

  readRoots(): Promise<Collection<TaggedObject>> {
    return this.#snapshot.readRoots();
  }

  readBlobs(): Promise<Collection<Blob>> {
    return this.#snapshot.readBlobs();
  }
}

/**
 * - must: give as a root a statement that the program composed itself, and put an object that came from
 *   elsewhere inside a statement of its own. Each root is recorded, Records are not signed, and nothing here
 *   checks whose a statement is.
 * - must: give a store whose roots hold no Record but those made here, and commit to it through this alone
 *   while it is shared. Every Record among its roots is read as one made here, however it came to be a root.
 */
export class RecordStore implements SqliteStore {
  readonly connection: SqliteConnection;
  readonly collections: Sql;
  readonly #store: SqliteStore;

  constructor(store: SqliteStore) {
    this.connection = store.connection;
    this.collections = store.collections;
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
    return this.#store.commit({ roots: roots.map(recordOf) });
  }

  blobsAtRevision(revision: number): Sql {
    return this.#store.blobsAtRevision(revision);
  }

  rootsAtRevision(revision: number): Sql {
    return this.#store.rootsAtRevision(revision);
  }

  async snapshot(): Promise<Snapshot> {
    return new RecordSnapshot(await this.#store.snapshot());
  }

  async snapshotAt(revision: number): Promise<Snapshot> {
    return new RecordSnapshot(await this.#store.snapshotAt(revision));
  }

  async snapshotNamed(name: Link<unknown>): Promise<Snapshot | undefined> {
    const snapshot = await this.#store.snapshotNamed(name);
    return snapshot && new RecordSnapshot(snapshot);
  }
}
