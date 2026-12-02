import { decodeObjectAt, type EncodedObject, type Link, linkOf, type Reader, type ValueMap } from "@estoc/object";
import { BlobWithClosure } from "./blob-with-closure.ts";
import type { Derivation, Expression, RowsExpression } from "./collection.ts";
import { groupsOfRows } from "./group.ts";
import { blobsByLinkOf, takeStep } from "./kept-steps.ts";
import type { FunctionTable } from "./mapping.ts";
import type { KeptObject, MemberQuery, OutcomeRowsQuery, SqliteBackend, Steps, Stretch } from "./sqlite-backend.ts";

/**
 * Blobs that stay as they are, for what is made of them to be read: the first so many of a store in
 * the order they were written, whatever is written to it afterwards, or the members of a collection
 * object.
 */
export class Source {
  readonly blobs: MemberQuery;
  readonly blobCount: number;
  readonly #heldBlobs: Reader;
  readonly #backend: SqliteBackend;
  readonly #functions: FunctionTable;

  /** `blobs` gives `blobCount` links, and `heldBlobs` gives the blobs that `backend` holds. */
  constructor(
    blobs: MemberQuery,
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

  /**
   * Each step that no outcome is kept of is taken first, those of what the derivation reads before
   * its own, so that what this gives finds the rows kept. The mapping is bound whether or not a step
   * is taken, so whether a function is missing does not turn on what is kept.
   */
  async outcomeRowsOf<F extends ValueMap>({ collection, mapping }: Derivation<F>): Promise<OutcomeRowsQuery> {
    const boundMapping = mapping.boundTo(this.#functions);
    const steps: Steps = { inputs: await collection.membersIn(this), mapping: mapping.definition.link };
    for (const input of await this.#backend.inputsLackingOutcome(steps))
      await takeStep(this.#backend, steps.mapping, boundMapping, await this.#blobAt(input));
    return { of: "outcomeRows", steps };
  }

  /**
   * The groups are kept, with the collection object of each, beside the rows they hold: what reads
   * a group reads its closure of what is kept and of the blobs. They are worked out of the rows each
   * time, and those kept before stay, whichever source they were of.
   */
  async groupsOf<F extends ValueMap>(rows: RowsExpression<F>, field: string): Promise<MemberQuery> {
    const groups = groupsOfRows(await this.objectsInOrder(rows, [field]), field);
    await this.#backend.keepObjects(blobsByLinkOf(groups.flatMap(({ group, members }) => [group, members])));
    return { of: "listed", links: groups.map(({ group }) => group.link) };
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

  /** The blob at `link` where it is one of `blobs`: one that the backend came to hold since is not given. */
  async get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    return (await this.#backend.hasAmong(link, this.blobs)) ? this.#heldBlobs.get(link) : undefined;
  }

  /**
   * The whole closure is read before any mapping is given the blob, so what the store fails to
   * give is thrown to whoever reads, and is not kept as what a mapping gave of the blob. A row is
   * read of what is kept for it: the store holds one only where it is an object written there.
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
    const bytes = await this.#backend.keptObjectAt(link);
    if (bytes !== undefined && linkOf(bytes) !== link) throw new Error(`the backend keeps another blob under ${link}`);
    return bytes;
  }
}

const decodedRows = <F extends ValueMap>(
  { schema }: RowsExpression<F>,
  rows: readonly KeptObject[],
): EncodedObject<F>[] => rows.map(({ link, bytes }) => decodeObjectAt(link, bytes, schema));

/**
 * The sources that the rows of one store are read of. What a mapping gave of a blob read of one is
 * kept for them all.
 */
export class KeptRows {
  readonly #backend: SqliteBackend;
  readonly #heldBlobs: Reader;
  readonly #functions: FunctionTable;

  /** `heldBlobs` gives the blobs that `backend` holds. */
  constructor(backend: SqliteBackend, heldBlobs: Reader, functions: FunctionTable) {
    this.#backend = backend;
    this.#heldBlobs = heldBlobs;
    this.#functions = functions;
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

  /** `members` lists each of them once, and the store holds their closures. */
  sourceOfMembers(members: readonly Link<unknown>[]): Source {
    return this.#sourceOf({ of: "listed", links: members }, members.length);
  }

  /**
   * A blob is put after the blobs it links to, so the first so many hold the closure of each of
   * them: reading one of them reads no blob written since, and a step whose outcome is kept reads no
   * blob to check it.
   */
  #sourceOfFirst(blobCount: number): Source {
    return this.#sourceOf({ of: "blobs", blobCount }, blobCount);
  }

  #sourceOf(blobs: MemberQuery, blobCount: number): Source {
    return new Source(blobs, blobCount, this.#heldBlobs, this.#backend, this.#functions);
  }
}
