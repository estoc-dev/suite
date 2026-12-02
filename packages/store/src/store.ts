import { type Bytes, type Link, linkOf, readObject } from "@estoc/object";
import {
  type Batch,
  closureIn,
  hashedBatchWith,
  hashedBlobs,
  leavesFirst,
  type RecordBatch,
  recordsOf,
} from "./batch.ts";
import { Collection, expressionOf, heldBlobs } from "./collection.ts";
import { collectionSchema, membersOf } from "./collection-object.ts";
import { FunctionTable } from "./mapping.ts";
import { KeptRows } from "./source.ts";
import type { SqliteBackend } from "./sqlite-backend.ts";

/**
 * - must: holding a blob says that it came in, and not whose it is, so what reads the blobs
 *   themselves reads a stranger's among them. A statement is the store's own where a Record links to
 *   it; one of the same schema that came in a bundle records nothing.
 * - must: a store keeps no rule about who reads what. Packages are given tasks of it, which read the
 *   whole of it, Secrets and Records as well, so what shows a part of it to an app, or sends a
 *   closure to another party, leaves out or refuses what is not to go there.
 * - must: Records are not signed, and `record` records any statement, so it is no boundary between
 *   the programs that share a store. A program records what it composed itself, and puts an object
 *   that came from elsewhere inside a statement of its own; the store does not enforce it.
 * - must: there is no transaction that reads and then writes. Two devices that each find something
 *   missing will both write it, so write what has to come out as one so that every device writes the
 *   same object, with the same link.
 */
export interface Store {
  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  write(batch: Batch): Promise<void>;
  record(batch: RecordBatch): Promise<void>;
  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>>;
  heldCollection(link: Link<unknown>): Promise<Collection>;
  snapshot(): Promise<Collection>;
  snapshotAt(blobCount: number): Promise<Collection>;
}

export class StoreOf implements Store {
  readonly #backend: SqliteBackend;
  readonly #keptRows: KeptRows;

  constructor(backend: SqliteBackend, functions: FunctionTable = new FunctionTable([])) {
    this.#backend = backend;
    this.#keptRows = new KeptRows(backend, this, functions);
  }

  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  async get(link: Link<unknown>): Promise<Bytes<unknown> | undefined> {
    const bytes = await this.#backend.get(link);
    if (bytes !== undefined && linkOf(bytes) !== link) throw new Error(`the backend holds another blob under ${link}`);
    return bytes;
  }

  async write({ roots, blobs }: Batch): Promise<void> {
    await this.#backend.put(await leavesFirst(roots, hashedBlobs(blobs), this.#backend));
  }

  async record({ statements, blobs }: RecordBatch): Promise<void> {
    const givenBlobs = hashedBlobs(blobs);
    const hashedBatch = hashedBatchWith(recordsOf(statements, givenBlobs), givenBlobs);
    // why: each Record goes after the closure of its statement, so the blobs listed up to a Record hold its statement whole.
    await this.#backend.put(await leavesFirst(hashedBatch.records, hashedBatch.blobs, this.#backend));
  }

  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>> {
    return closureIn(this, link);
  }

  async heldCollection(link: Link<unknown>): Promise<Collection> {
    const members = membersOf(await readObject(this, link, collectionSchema));
    return new Collection(expressionOf(heldBlobs), this.#keptRows.sourceOfMembers(members));
  }

  async snapshot(): Promise<Collection> {
    return new Collection(expressionOf(heldBlobs), await this.#keptRows.source());
  }

  async snapshotAt(blobCount: number): Promise<Collection> {
    return new Collection(expressionOf(heldBlobs), await this.#keptRows.sourceAt(blobCount));
  }
}

export const Store: new (backend: SqliteBackend, functions?: FunctionTable) => Store = StoreOf;
