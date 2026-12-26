import { type Blob, DataObject, DecodedObject, decodeBlob, type Link, type Scope, TaggedObject } from "@estoc/object";
import {
  type Batch,
  type CommittedRoot,
  RefusedBatch,
  type Snapshot,
  type SqliteStore,
  type Store,
} from "@estoc/store";
import { readBytes, type Sql, type SqliteConnection, type SqliteValue, sql, verbatim } from "@estoc/store/sqlite";
import { isRecord, recordOf, recordSchema } from "./record.ts";

const statementOfRecord = "statement_of_record";

const noBlobs: Scope = { get: async () => undefined };

function readStatementOfRecord([bytes]: readonly SqliteValue[]): Link<unknown> | null {
  const blob = decodeBlob(readBytes(bytes));
  if (!(blob instanceof DecodedObject) || !isRecord(blob)) return null;
  // why: over a scope that holds no blob, as the link to the statement is taken of the Record and not followed.
  return new DataObject(new TaggedObject(blob, noBlobs), recordSchema).data.object.link;
}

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
    const record = unheldBlobs.find(isRecord);
    if (record !== undefined)
      throw new RefusedBatch(`${record.link} is a Record, which the store makes of a root and is not given`);
    return unheldBlobs;
  }

  async readRoots(): Promise<CommittedRoot[]> {
    const statements: CommittedRoot[] = [];
    for (const { link, revision } of await this.#snapshot.readRoots()) {
      const root = await this.#snapshot.readObject(link);
      if (isRecord(root)) statements.push({ link: new DataObject(root, recordSchema).data.object.link, revision });
    }
    return statements;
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
  readonly #store: SqliteStore;

  constructor(store: SqliteStore) {
    this.connection = store.connection;
    this.#store = store;
    this.connection.defineFunctionNamed(statementOfRecord, readStatementOfRecord);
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
    return sql`
      SELECT ${verbatim(statementOfRecord)}(blobs.bytes) AS link, roots.revision AS revision
      FROM (${this.#store.rootsAtRevision(revision)}) roots
      JOIN (${this.#store.blobsAtRevision(revision)}) blobs ON blobs.link = roots.link
      WHERE ${verbatim(statementOfRecord)}(blobs.bytes) IS NOT NULL`;
  }

  async snapshot(): Promise<Snapshot> {
    return new RecordSnapshot(await this.#store.snapshot(), this);
  }

  async snapshotAt(revision: number): Promise<Snapshot> {
    return new RecordSnapshot(await this.#store.snapshotAt(revision), this);
  }
}
