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
import { derivationOf, type UniformCollection } from "./collection.ts";
import { collectionSchema, membersOf } from "./collection-object.ts";
import { Rows } from "./rows.ts";
import { blobSetOf, KeptRows, recordedStatementsIn } from "./scan.ts";

export interface Scannable {
  /**
   * - A blob that a part of the collection throws on gives no rows of that part, and a failure
   *   among the `results` of the collection.
   * - A failure does not make the scan throw: anyone can send a blob that a part fails on, and that
   *   would stop the other rows from being read. What needs every row scans the `results` of the
   *   collection for failures, and those of each one it reads, where it holds that one: a module
   *   may keep to itself a collection that the one it gives reads.
   * - What a part reads, a blob or a row of another collection, is read with its closure before the
   *   part is given it. A blob of that closure is taken from the collections read, which give their
   *   rows and the schema of those, or from the blobs that the scan is over. When it is in neither,
   *   or the store throws or gives no blob for it, the scan throws, and that is no failure among
   *   the `results`.
   */
  scan<F extends ValueMap>(collection: UniformCollection<F>): Promise<Rows<F>>;
}

/**
 * - Holding a blob says that it came in, and not whose it is: what reads the blobs themselves reads
 *   a stranger's among them. A statement is the store's own where a Record links to it, and only
 *   `record` writes a Record: every batch that gives one is refused, so a statement of the same
 *   schema that came in a bundle records nothing.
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
  // For links of several kinds at once, as in an array of the links of objects
  // and signatures: TypeScript infers `T` from one kind and refuses the others.
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  write(batch: Batch): Promise<void>;
  record(batch: RecordBatch): Promise<void>;
  /** A write cut short can leave a blob here that no root reaches. */
  blobs(): AsyncIterable<Link<unknown>>;
  /** The statements recorded, in the order their Records were first written. It reads every blob held. */
  records(): AsyncIterable<Link<EncodedObject>>;
  recordedStatements(): Promise<RecordedStatements>;
  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>>;
  /**
   * - Over the collection `heldBlobs` gives the members. So an index made of it alone gives the
   *   rows and the results that it gives of the members in the store, and none of any other blob
   *   held. Each member is read with its closure, which the store holds; a blob that is in a closure
   *   and is not a member is not read for rows of its own.
   * - The rows that another scan gave have their members written down, so what is made of them gives
   *   of those rows here as well, whether or not any came of a member.
   * - The scan is over the members and their closures, and over no other blob that the store
   *   holds.
   * - What is recorded in a collection is what the Records among its members link to, which the
   *   store wrote as it did every Record it holds. A statement that the store recorded gives no row
   *   of what an index reads from the records unless its Record is a member, whether or not the
   *   statement is one itself.
   * - The rows are worked out at each scan, and none is kept for the next.
   */
  heldCollection(link: Link<unknown>): Promise<Scannable>;
  /**
   * - A store keeps the rows of each uniform collection it is scanned for, and its results, so a
   *   later scan gives it only the members listed since the last scan for it that gave rows.
   *   Each is read with its closure, and any of these can be a blob put before.
   * - A scan is over the blobs that the store held when the scan listed them. One written after
   *   that is not among them, though the store holds it by the time a row that links to it is read.
   */
  scan<F extends ValueMap>(collection: UniformCollection<F>): Promise<Rows<F>>;
}

export interface RecordedStatements {
  /** In the order their Records were first written. */
  readonly statements: readonly Link<EncodedObject>[];
  /**
   * How many blobs the store held when the statements were read. A store only grows and its records
   * come of the blobs held alone, so the statements read while it holds as many are these.
   */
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

  recordedStatements(): Promise<RecordedStatements> {
    return this.#keptRows.read(async (blobSet) => ({
      statements: await recordedStatementsIn(blobSet),
      blobCount: blobSet.blobCount,
    }));
  }

  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>> {
    return closureIn(this, link);
  }

  async heldCollection(link: Link<unknown>): Promise<Scannable> {
    const members = membersOf(await readObject(this, link, collectionSchema));
    // Each scan reads the closures anew, so one that follows a failure of the store to read is not
    // given that failure.
    return {
      scan: async (collection) => new Rows(await (await blobSetOf(members, this)).rowsOf(derivationOf(collection))),
    };
  }

  scan<F extends ValueMap>(collection: UniformCollection<F>): Promise<Rows<F>> {
    return this.#keptRows.read(async (blobSet) => new Rows(await blobSet.rowsOf(derivationOf(collection))));
  }
}

export const Store: new (backend: Backend) => Store = StoreOf;
