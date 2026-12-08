import type { Link } from "@estoc/object";
import type { BlobsBackend } from "./blobs-backend.ts";
import { Collection, expressionOf, heldBlobs } from "./collection.ts";
import { readMembers } from "./collection-object.ts";
import { FunctionTable } from "./mapping.ts";
import { type MemberQuery, OutcomesBackend } from "./outcomes-backend.ts";
import { type MemberBlobs, Source } from "./source.ts";
import type { SqliteDatabase } from "./sqlite.ts";
import { type Snapshot, Store } from "./store.ts";

/**
 * why: it carries its store and stands for none, so a blob is written, or read outside a snapshot, in
 * one place, and a caller is handed either a store or this.
 */
export interface CollectionQueryable {
  readonly store: Store;
  heldCollection(link: Link<unknown>): Promise<Collection>;
  snapshot(): Promise<Collection>;
  snapshotAt(blobCount: number): Promise<Collection>;
}

class CollectionQueryableOf implements CollectionQueryable {
  readonly store: Store;
  readonly #backend: OutcomesBackend;
  readonly #functions: FunctionTable;

  constructor(blobs: BlobsBackend, functions: FunctionTable = new FunctionTable([]), database?: SqliteDatabase) {
    this.store = new Store(blobs);
    this.#backend = new OutcomesBackend(blobs, database);
    this.#functions = functions;
  }

  async heldCollection(link: Link<unknown>): Promise<Collection> {
    const members = await readMembers(this.store, link);
    return this.#collectionOf(
      { of: "listed", links: members },
      { blobCount: members.size, get: async (member) => (members.has(member) ? this.store.get(member) : undefined) },
    );
  }

  async snapshot(): Promise<Collection> {
    return this.#collectionOfFirst(await this.store.snapshot());
  }

  async snapshotAt(blobCount: number): Promise<Collection> {
    return this.#collectionOfFirst(await this.store.snapshotAt(blobCount));
  }

  #collectionOfFirst(snapshot: Snapshot): Collection {
    return this.#collectionOf({ of: "blobs", blobCount: snapshot.blobCount }, snapshot);
  }

  #collectionOf(blobs: MemberQuery, memberBlobs: MemberBlobs): Collection {
    return new Collection(
      expressionOf(heldBlobs),
      new Source(blobs, memberBlobs, this.store, this.#backend, this.#functions),
    );
  }
}

/**
 * - why: given the backend of the blobs and no store, since its database is attached to the connection of
 *   that backend, and a store passed beside it could be of another.
 * - why: the outcomes kept in `database` are not tied to one file of blobs; what a mapping gives of a blob
 *   depends on the blob and its closure alone, so several of these may keep to the same file, each on a
 *   backend of its own. Left out, they are kept in memory.
 * - must: give `database` a file of its own, apart from that of any blobs.
 * - must: what reads an outcome kept there takes it as what the mapping gave, with nothing to check it
 *   against, so the file of the outcomes is trusted as that of the blobs is.
 * - must: nothing in the file of the outcomes says which code gave it. Where a mapping comes to give
 *   something else under the same definition, as after a change to what the package does with a blob
 *   or to a function given under a name, or where the package comes to keep an outcome otherwise,
 *   delete the file while nothing has it open; what finds no outcome there reads the blob again.
 * - must: the file is not encrypted, and the rows kept may hold what was taken out of Secrets, so put
 *   it where only its user can read it.
 */
export const CollectionQueryable: new (
  blobs: BlobsBackend,
  functions?: FunctionTable,
  database?: SqliteDatabase,
) => CollectionQueryable = CollectionQueryableOf;
