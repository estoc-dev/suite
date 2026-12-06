import { decodeObjectAt, type EncodedObject, type Link, linkOf, type Reader, type ValueMap } from "@estoc/object";
import { BlobWithClosure } from "./blob-with-closure.ts";
import type { Derivation, Expression, RowsExpression } from "./collection.ts";
import { groupsOfRows } from "./group.ts";
import { blobsByLinkOf, takeStep } from "./kept-steps.ts";
import type { FunctionTable } from "./mapping.ts";
import type {
  BlobsQuery,
  KeptObject,
  MemberQuery,
  OutcomeRowsQuery,
  SqliteBackend,
  Steps,
  Stretch,
  Transaction,
} from "./sqlite-backend.ts";

export class SourceInTransaction {
  readonly blobs: BlobsQuery;
  readonly #heldBlobs: Reader;
  readonly #transaction: Transaction;
  readonly #functions: FunctionTable;

  constructor(blobs: BlobsQuery, heldBlobs: Reader, transaction: Transaction, functions: FunctionTable) {
    this.blobs = blobs;
    this.#heldBlobs = heldBlobs;
    this.#transaction = transaction;
    this.#functions = functions;
  }

  /** why: the mapping is bound whether or not a step is taken, so whether a function is missing does not turn on what is kept. */
  async outcomeRowsOf<F extends ValueMap>({ collection, mapping }: Derivation<F>): Promise<OutcomeRowsQuery> {
    const boundMapping = mapping.boundTo(this.#functions);
    const steps: Steps = { inputs: await collection.membersIn(this), mapping: mapping.definition.link };
    for (const input of await this.#transaction.inputsLackingOutcome(steps))
      await takeStep(this.#transaction, steps.mapping, boundMapping, await this.#blobAt(input));
    return { of: "outcomeRows", steps };
  }

  /**
   * why: the groups are kept, with the collection object of each, beside the rows they hold, since
   * what reads a group reads its closure of what is kept and of the blobs.
   */
  async groupsOf<F extends ValueMap>(rows: RowsExpression<F>, field: string): Promise<MemberQuery> {
    const groups = groupsOfRows(await this.objectsInOrder(rows, [field]), field);
    await this.#transaction.keepObjects(blobsByLinkOf(groups.flatMap(({ group, members }) => [group, members])));
    return { of: "listed", links: new Set(groups.map(({ group }) => group.link)) };
  }

  async objectsOf<F extends ValueMap>(rows: RowsExpression<F>): Promise<EncodedObject<F>[]> {
    return decodedRows(rows, await this.#transaction.objectsOf(await rows.rowsIn(this)));
  }

  async objectsInOrder<F extends ValueMap>(
    rows: RowsExpression<F>,
    by: readonly string[],
    stretch?: Stretch,
  ): Promise<EncodedObject<F>[]> {
    return decodedRows(rows, await this.#transaction.rowsInOrder({ rows: await rows.rowsIn(this), by }, stretch));
  }

  async memberCountOf(expression: Expression): Promise<number> {
    return this.#transaction.countOf(await expression.membersIn(this));
  }

  async membersOf(expression: Expression, stretch?: Stretch): Promise<Link<unknown>[]> {
    return this.#transaction.linksOf(await expression.membersIn(this), stretch);
  }

  /**
   * - why: the whole closure is read before any mapping is given the blob, so what the store fails
   *   to give is thrown to whoever reads, and is not kept as what a mapping gave of the blob.
   * - why: a row is read of what is kept for it first, since the store holds one only where it is an
   *   object written there.
   */
  #blobAt(link: Link<unknown>): Promise<BlobWithClosure> {
    const closureBlobs: Reader = {
      get: async (blobLink) => {
        const bytes = (await this.#keptObjectAt(blobLink)) ?? (await this.#heldBlobs.get(blobLink));
        if (bytes === undefined)
          throw new Error(`${link} is read of a store that gives no blob for ${blobLink} of its closure`);
        return bytes;
      },
    };
    return BlobWithClosure.readFrom(closureBlobs, link);
  }

  async #keptObjectAt(link: Link<unknown>): Promise<Uint8Array | undefined> {
    const bytes = await this.#transaction.keptObjectAt(link);
    if (bytes !== undefined && linkOf(bytes) !== link) throw new Error(`the backend keeps another blob under ${link}`);
    return bytes;
  }
}

export class Source {
  readonly blobs: BlobsQuery;
  readonly blobCount: number;
  readonly #heldBlobs: Reader;
  readonly #backend: SqliteBackend;
  readonly #functions: FunctionTable;

  /** must: `blobs` gives `blobCount` links, and `heldBlobs` gives the blobs that `backend` holds. */
  constructor(
    blobs: BlobsQuery,
    blobCount: number,
    heldBlobs: Reader,
    backend: SqliteBackend,
    functions: FunctionTable,
  ) {
    this.blobs = blobs;
    this.blobCount = blobCount;
    this.#heldBlobs = heldBlobs;
    this.#backend = backend;
    this.#functions = functions;
  }

  objectsOf<F extends ValueMap>(rows: RowsExpression<F>): Promise<EncodedObject<F>[]> {
    return this.#read((source) => source.objectsOf(rows));
  }

  objectsInOrder<F extends ValueMap>(
    rows: RowsExpression<F>,
    by: readonly string[],
    stretch?: Stretch,
  ): Promise<EncodedObject<F>[]> {
    return this.#read((source) => source.objectsInOrder(rows, by, stretch));
  }

  memberCountOf(expression: Expression): Promise<number> {
    return this.#read((source) => source.memberCountOf(expression));
  }

  membersOf(expression: Expression, stretch?: Stretch): Promise<Link<unknown>[]> {
    return this.#read((source) => source.membersOf(expression, stretch));
  }

  /** why: a blob that the backend came to hold since the source was taken is no part of `blobs`. */
  async get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    return (await this.#backend.hasAmong(link, this.blobs)) ? this.#heldBlobs.get(link) : undefined;
  }

  /**
   * why: one transaction for all that a reading keeps, since each one committed syncs the files, and
   * a reading takes a step for each blob it has no outcome of.
   */
  #read<T>(read: (source: SourceInTransaction) => Promise<T>): Promise<T> {
    return this.#backend.transact((transaction) =>
      read(new SourceInTransaction(this.blobs, this.#heldBlobs, transaction, this.#functions)),
    );
  }
}

const decodedRows = <F extends ValueMap>(
  { schema }: RowsExpression<F>,
  rows: readonly KeptObject[],
): EncodedObject<F>[] => rows.map(({ link, bytes }) => decodeObjectAt(link, bytes, schema));

export class KeptRows {
  readonly #backend: SqliteBackend;
  readonly #heldBlobs: Reader;
  readonly #functions: FunctionTable;

  /** must: `heldBlobs` gives the blobs that `backend` holds. */
  constructor(backend: SqliteBackend, heldBlobs: Reader, functions: FunctionTable) {
    this.#backend = backend;
    this.#heldBlobs = heldBlobs;
    this.#functions = functions;
  }

  async source(): Promise<Source> {
    return this.#sourceOfFirst(await this.#backend.blobCount());
  }

  async sourceAt(blobCount: number): Promise<Source> {
    if (!Number.isInteger(blobCount) || blobCount < 0)
      throw new Error(`a snapshot is of a count of blobs, which ${blobCount} is not`);
    const heldCount = await this.#backend.blobCount();
    if (blobCount > heldCount)
      throw new Error(
        `a snapshot is of blobs that the store holds, and it holds ${heldCount}, fewer than ${blobCount}`,
      );
    return this.#sourceOfFirst(blobCount);
  }

  /** must: the store holds the closures of `members`. */
  sourceOfMembers(members: ReadonlySet<Link<unknown>>): Source {
    return this.#sourceOf({ of: "listed", links: members }, members.size);
  }

  /**
   * why: a blob is put after the blobs it links to, so the first so many hold the closure of each of
   * them; reading one of them reads no blob written since, and a step whose outcome is kept reads no
   * blob to check it.
   */
  #sourceOfFirst(blobCount: number): Source {
    return this.#sourceOf({ of: "blobs", blobCount }, blobCount);
  }

  #sourceOf(blobs: BlobsQuery, blobCount: number): Source {
    return new Source(blobs, blobCount, this.#heldBlobs, this.#backend, this.#functions);
  }
}
