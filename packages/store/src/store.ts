import { type Bytes, type EncodedObject, type Link, readObject } from "@estoc/object";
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
import { Collection, expressionOf, heldBlobs } from "./collection.ts";
import { collectionSchema, membersOf } from "./collection-object.ts";
import type { KeptOutcomes } from "./kept-outcomes.ts";
import { KeptSteps } from "./kept-steps.ts";
import { MemoryKeptOutcomes } from "./memory.ts";
import { KeptRows, recordedStatementsIn } from "./source.ts";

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
export interface Store {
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
  /**
   * The blobs that the collection object at `link` lists, as a collection to read and to bind
   * others to: they are its members, whatever the store comes to hold.
   */
  heldCollection(link: Link<unknown>): Promise<Collection>;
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

  constructor(backend: Backend, keptOutcomes: KeptOutcomes = new MemoryKeptOutcomes()) {
    this.#backend = backend;
    this.#keptRows = new KeptRows(this, (start) => backend.blobs(start), new KeptSteps(keptOutcomes));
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

  async heldCollection(link: Link<unknown>): Promise<Collection> {
    const members = membersOf(await readObject(this, link, collectionSchema));
    return new Collection(expressionOf(heldBlobs), this.#keptRows.sourceOfMembers(members));
  }

  async snapshot(): Promise<Collection> {
    return new Collection(expressionOf(heldBlobs), await this.#keptRows.source());
  }
}

export const Store: new (backend: Backend, keptOutcomes?: KeptOutcomes) => Store = StoreOf;
