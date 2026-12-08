import type { Link } from "@estoc/object";
import { Collection, expressionOf, heldBlobs } from "./collection.ts";
import { readMembers } from "./collection-object.ts";
import { FunctionTable } from "./mapping.ts";
import type { MemberQuery, OutcomesBackend } from "./outcomes-backend.ts";
import { type MemberBlobs, Source } from "./source.ts";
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

  constructor(backend: OutcomesBackend, functions: FunctionTable = new FunctionTable([])) {
    this.store = new Store(backend.blobs);
    this.#backend = backend;
    this.#functions = functions;
  }

  /** must: the store holds the closures of the members that the collection at `link` lists. */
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
 * why: given the backend of the outcomes and no store, since that backend reads the blobs of one
 * connection, and a store passed beside it could be of another.
 */
export const CollectionQueryable: new (backend: OutcomesBackend, functions?: FunctionTable) => CollectionQueryable =
  CollectionQueryableOf;
