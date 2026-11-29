import { type Bytes, type EncodedObject, type Link, readObject, type ValueMap } from "@estoc/object";
import { type Backend, blobIn } from "./backend.ts";
import {
  type Batch,
  closureIn,
  hashedBatchWith,
  hashedBlobs,
  leavesFirst,
  type RecordBatch,
  recordsOf,
} from "./batch.ts";
import { Collection, expressionOf, heldBlobs, sourceOf, type UniformCollection } from "./collection.ts";
import { collectionSchema, membersOf } from "./collection-object.ts";
import { blobSetOf, KeptRows, recordedStatementsIn, type Source } from "./scan.ts";

export interface Scannable {
  /**
   * - A collection bound to a source is given back as it is. One bound to none is bound to what is
   *   scanned, as it is now.
   * - A part that throws on a blob does not make the reading throw: anyone can send a blob that a
   *   part fails on, and that would stop the other rows from being read. What needs every row reads
   *   the `results` of the collection for failures, and those of each one it reads, where it holds
   *   that one: a module may keep to itself a collection that the one it gives reads.
   * - Rows are worked out when the collection is read, so what the store fails to read of them is
   *   thrown there. A scan throws only where it binds the collection and the store fails to list
   *   its blobs.
   */
  scan<F extends ValueMap>(collection: UniformCollection<F>): Promise<UniformCollection<F>>;
}

/**
 * - Holding a blob says that it came in, and not whose it is: what reads the blobs themselves reads
 *   a stranger's among them. A statement is the store's own where a Record links to it, so one of
 *   the same schema that came in a bundle records nothing.
 * - A store keeps no rule about who reads what. Packages are given the whole of it, Secrets and
 *   Records as well, and what shows a part of it to an app, or sends a closure to another party,
 *   leaves out or refuses what is not to go there.
 * - Records are not signed, and `record` records any statement, so it is no boundary between the
 *   programs that share a store. A program records what it composed itself, and puts an object
 *   that came from elsewhere inside a statement of its own; the store does not enforce it.
 * - There is no transaction that reads and then writes. Two devices that each find something
 *   missing will both write it, so what has to come out as one is written so that every device
 *   writes the same object, with the same link.
 */
export interface Store extends Scannable {
  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  write(batch: Batch): Promise<void>;
  record(batch: RecordBatch): Promise<void>;
  /** A write cut short can leave a blob here that no root reaches. */
  blobs(): AsyncIterable<Link<unknown>>;
  /** The statements recorded, in the order their Records were first written. It reads every blob held. */
  records(): AsyncIterable<Link<EncodedObject>>;
  recordedStatements(): Promise<RecordedStatements>;
  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>>;
  heldCollection(link: Link<unknown>): Promise<Scannable>;
  /**
   * The blobs held now, as a collection to read and to bind others to. What is written afterwards
   * is no part of it, and another snapshot holds that.
   */
  snapshot(): Promise<Collection>;
}

export interface RecordedStatements {
  /** In the order their Records were first written. */
  readonly statements: readonly Link<EncodedObject>[];
  /** As the `blobCount` of a snapshot: the statements read while the store holds as many are these. */
  readonly blobCount: number;
}

export class StoreOf implements Store {
  readonly #backend: Backend;
  readonly #keptRows: KeptRows;

  constructor(backend: Backend) {
    this.#backend = backend;
    this.#keptRows = new KeptRows(this, (start) => backend.blobs(start));
  }

  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined> {
    return blobIn(this.#backend, link);
  }

  async write({ roots, blobs }: Batch): Promise<void> {
    await this.#backend.put(await leavesFirst(roots, hashedBlobs(blobs), this.#backend));
  }

  async record({ statements, blobs }: RecordBatch): Promise<void> {
    const givenBlobs = hashedBlobs(blobs);
    const hashedBatch = hashedBatchWith(recordsOf(statements, givenBlobs), givenBlobs);
    // Each Record goes after the closure of its statement, so a write cut short keeps no Record of
    // a statement the store does not hold whole.
    await this.#backend.put(await leavesFirst(hashedBatch.records, hashedBatch.blobs, this.#backend));
  }

  blobs(): AsyncIterable<Link<unknown>> {
    return this.#backend.blobs();
  }

  async *records(): AsyncIterable<Link<EncodedObject>> {
    yield* (await this.recordedStatements()).statements;
  }

  async recordedStatements(): Promise<RecordedStatements> {
    return (await this.#keptRows.source()).read(async (blobSet) => ({
      statements: await recordedStatementsIn(blobSet),
      blobCount: blobSet.blobCount,
    }));
  }

  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>> {
    return closureIn(this, link);
  }

  async heldCollection(link: Link<unknown>): Promise<Scannable> {
    const members = membersOf(await readObject(this, link, collectionSchema));
    // Each reading reads the closures anew, so one that follows a failure of the store to read is
    // not given that failure.
    const source: Source = { blobCount: members.length, read: async (use) => use(await blobSetOf(members, this)) };
    const heldMembers = new Collection(expressionOf(heldBlobs), source);
    return { scan: (collection) => boundWhereUnbound(collection, async () => heldMembers) };
  }

  async scan<F extends ValueMap>(collection: UniformCollection<F>): Promise<UniformCollection<F>> {
    return boundWhereUnbound(collection, () => this.snapshot());
  }

  async snapshot(): Promise<Collection> {
    return new Collection(expressionOf(heldBlobs), await this.#keptRows.source());
  }
}

async function boundWhereUnbound<F extends ValueMap>(
  collection: UniformCollection<F>,
  scanned: () => Promise<Collection>,
): Promise<UniformCollection<F>> {
  return sourceOf(collection) === undefined ? collection.boundTo(await scanned()) : collection;
}

export const Store: new (backend: Backend) => Store = StoreOf;
