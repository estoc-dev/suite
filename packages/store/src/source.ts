import { decodeObjectAt, type EncodedObject, type Link, linkOf, type Reader, type ValueMap } from "@estoc/object";
import { closureIn } from "./batch.ts";
import { BlobWithClosure } from "./blob-with-closure.ts";
import {
  type Derivation,
  type Expression,
  expressionOf,
  type RowsExpression,
  recordedStatements,
} from "./collection.ts";
import { takeStep } from "./kept-steps.ts";
import type { KeptObject, MemberQuery, OutcomeRowsQuery, SqliteBackend, Steps, Stretch } from "./sqlite-backend.ts";

/**
 * Blobs that stay as they are: the first so many of a store in the order they were written,
 * whatever is written to it afterwards, or the members of a collection object with their closures.
 */
export interface Source {
  readonly blobCount: number;
  read<T>(use: (reading: Reading) => Promise<T>): Promise<T>;
}

/**
 * The blobs of one source, for what is made of them to be read. Which blobs and rows something
 * gives is asked of the backend, so none of them are listed here.
 */
export class Reading {
  /** What gives the blobs of the source. */
  readonly blobs: MemberQuery;
  readonly #sourceBlobs: Reader;
  readonly #backend: SqliteBackend;

  /** `sourceBlobs` gives the blobs of the source, and none for any other link. */
  constructor(blobs: MemberQuery, sourceBlobs: Reader, backend: SqliteBackend) {
    this.blobs = blobs;
    this.#sourceBlobs = sourceBlobs;
    this.#backend = backend;
  }

  /**
   * Each step that no outcome is kept of is taken first, those of what `derivation` reads before
   * its own, so that what this gives finds the rows kept.
   */
  async outcomeRowsOf<F extends ValueMap>(derivation: Derivation<F>): Promise<OutcomeRowsQuery> {
    const steps: Steps[] = [];
    for (const [collection, parts] of derivation.partsByCollection) {
      const inputs = await collection.membersIn(this);
      const stepsOfParts = { inputs, mappings: parts.map(({ mapping }) => mapping.definition.link) };
      for (const input of await this.#backend.inputsLackingOutcome(stepsOfParts)) {
        // What the source fails to give is thrown here and is the outcome of no step.
        const blob = await this.#blobAt(input);
        for (const { mapping } of parts)
          if (!(await this.#backend.hasOutcome(mapping.definition.link, input)))
            await takeStep(this.#backend, mapping, blob);
      }
      steps.push(stepsOfParts);
    }
    return { of: "outcomeRows", steps };
  }

  async objectsOf<F extends ValueMap>(rows: RowsExpression<F>): Promise<EncodedObject<F>[]> {
    return decodedRows(rows, await this.#backend.objectsOf(await rows.rowsIn(this)));
  }

  async objectsInOrder<F extends ValueMap>(
    rows: RowsExpression<F>,
    by: readonly string[],
    stretch?: Stretch,
  ): Promise<EncodedObject<F>[]> {
    return decodedRows(rows, await this.#backend.rowsInOrder({ rows: await rows.rowsIn(this), by }, stretch));
  }

  async memberCountOf(expression: Expression): Promise<number> {
    return this.#backend.countOf(await expression.membersIn(this));
  }

  async membersOf(expression: Expression, stretch?: Stretch): Promise<Link<unknown>[]> {
    return this.#backend.linksOf(await expression.membersIn(this), stretch);
  }

  /**
   * The closure is read before any mapping is given the blob: of the blobs of the source, and of
   * what is kept for a row, which is written to no store. It throws where neither gives a blob of
   * the closure.
   */
  #blobAt(link: Link<unknown>): Promise<BlobWithClosure> {
    const closureBlobs: Reader = {
      get: async (blobLink) => {
        const bytes = (await this.#sourceBlobs.get(blobLink)) ?? (await this.#keptObjectAt(blobLink));
        if (bytes === undefined)
          throw new Error(`${link} is read of a source that gives no blob for ${blobLink} of its closure`);
        return bytes;
      },
    };
    return BlobWithClosure.readFrom(closureBlobs, link);
  }

  async #keptObjectAt(link: Link<unknown>): Promise<Uint8Array | undefined> {
    const bytes = await this.#backend.keptObjectAt(link);
    if (bytes !== undefined && linkOf(bytes) !== link) throw new Error(`the backend keeps another blob under ${link}`);
    return bytes;
  }
}

const decodedRows = <F extends ValueMap>(
  { schema }: RowsExpression<F>,
  rows: readonly KeptObject[],
): EncodedObject<F>[] => rows.map(({ link, bytes }) => decodeObjectAt(link, bytes, schema));

/** In the order their Records come among the blobs of the source. */
export async function recordedStatementsIn(reading: Reading): Promise<readonly Link<EncodedObject>[]> {
  return (await reading.membersOf(expressionOf(recordedStatements))) as Link<EncodedObject>[];
}

/**
 * The sources that the rows of one store are read of. What a mapping gave of a blob in a reading of
 * one is kept for the readings of them all.
 */
export class KeptRows {
  readonly #backend: SqliteBackend;
  readonly #heldBlobs: Reader;
  #lastTurn: Promise<void> = Promise.resolve();

  /** `heldBlobs` gives the blobs that `backend` holds. */
  constructor(backend: SqliteBackend, heldBlobs: Reader) {
    this.#backend = backend;
    this.#heldBlobs = heldBlobs;
  }

  /** The store as it is now: what is written to it afterwards is no part of it. */
  async source(): Promise<Source> {
    return this.#sourceOfFirst(await this.#backend.blobCount());
  }

  /** The first `blobCount` blobs of the store, in the order they were written. */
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

  /**
   * `members` lists each of them once, and the store holds their closures. Each reading reads the
   * closures anew, so one that follows a failure of the store to read is not given that failure.
   */
  sourceOfMembers(members: readonly Link<unknown>[]): Source {
    return {
      blobCount: members.length,
      read: async (use) => {
        const closures = await closuresIn(this.#heldBlobs, members);
        const closureBlobs: Reader = { get: (link) => closures.get(link) };
        return use(new Reading({ of: "listed", links: members }, closureBlobs, this.#backend));
      },
    };
  }

  /**
   * - A blob is put after its closure, so the first so many hold the closure of each of them, and
   *   a step whose outcome is kept reads no blob to check it.
   * - One reading of it goes at a time, so of those that overlap one takes each step and the others
   *   find its outcome kept. What an index reads therefore waits without end if it reads the rows of
   *   the same store.
   */
  #sourceOfFirst(blobCount: number): Source {
    // A blob written since is held by the store, and is not one that a reading is over.
    const sourceBlobs: Reader = {
      get: async (link) =>
        (await this.#backend.hasAmongFirst(blobCount, link)) ? this.#heldBlobs.get(link) : undefined,
    };
    const reading = new Reading({ of: "blobs", blobCount }, sourceBlobs, this.#backend);
    return { blobCount, read: (use) => this.#inTurn(() => use(reading)) };
  }

  #inTurn<T>(take: () => Promise<T>): Promise<T> {
    const turn = this.#lastTurn.then(take);
    // Only that the turn is done is kept, so what it gave goes when whoever asked for it lets go.
    this.#lastTurn = turn.then(
      () => {},
      () => {},
    );
    return turn;
  }
}

async function closuresIn(
  reader: Reader,
  links: readonly Link<unknown>[],
): Promise<ReadonlyMap<Link<unknown>, Uint8Array>> {
  const blobs = new Map<Link<unknown>, Uint8Array>();
  for (const link of links) for (const [blobLink, bytes] of await closureIn(reader, link)) blobs.set(blobLink, bytes);
  return blobs;
}
