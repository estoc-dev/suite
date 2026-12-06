import { decodeObjectAt, type EncodedObject, type Link, linkOf, type Reader, type ValueMap } from "@estoc/object";
import { BlobWithClosure } from "./blob-with-closure.ts";
import type { Derivation, Expression, RowsExpression } from "./collection.ts";
import { groupsOfRows } from "./group.ts";
import { blobsByLinkOf, takenStepOf } from "./kept-steps.ts";
import type { FunctionTable } from "./mapping.ts";
import type {
  KeptObject,
  MemberQuery,
  OutcomeRowsQuery,
  SqliteBackend,
  Steps,
  Stretch,
  TakenStep,
} from "./sqlite-backend.ts";

export class Source {
  readonly blobs: MemberQuery;
  readonly blobCount: number;
  readonly #heldBlobs: Reader;
  readonly #backend: SqliteBackend;
  readonly #functions: FunctionTable;

  /** must: `blobs` gives `blobCount` links, and `heldBlobs` gives the blobs that `backend` holds. */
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
   * - why: the mapping is bound whether or not a step is taken, so whether a function is missing does
   *   not turn on what is kept.
   * - why: the steps are all taken before any is kept, and kept in one transaction. Each one
   *   committed syncs the files, and one left open while a function is waited for keeps its locks on
   *   them meanwhile.
   */
  async outcomeRowsOf<F extends ValueMap>({ collection, mapping }: Derivation<F>): Promise<OutcomeRowsQuery> {
    const boundMapping = mapping.boundTo(this.#functions);
    const steps: Steps = { inputs: await collection.membersIn(this), mapping: mapping.definition.link };
    const takenSteps: TakenStep[] = [];
    for (const input of await this.#backend.inputsLackingOutcome(steps))
      takenSteps.push(await takenStepOf(boundMapping, await this.#blobAt(input)));
    await this.#backend.keep(steps.mapping, takenSteps);
    return { of: "outcomeRows", steps };
  }

  /**
   * why: the groups are kept, with the collection object of each, beside the rows they hold, since
   * what reads a group reads its closure of what is kept and of the blobs.
   */
  async groupsOf<F extends ValueMap>(rows: RowsExpression<F>, field: string): Promise<MemberQuery> {
    const groups = groupsOfRows(await this.objectsInOrder(rows, [field]), field);
    await this.#backend.keepObjects(blobsByLinkOf(groups.flatMap(({ group, members }) => [group, members])));
    return { of: "listed", links: new Set(groups.map(({ group }) => group.link)) };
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

  /** why: a blob that the backend came to hold since the source was taken is no part of `blobs`. */
  async get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    return (await this.#backend.hasAmong(link, this.blobs)) ? this.#heldBlobs.get(link) : undefined;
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
    const bytes = await this.#backend.keptObjectAt(link);
    if (bytes !== undefined && linkOf(bytes) !== link) throw new Error(`the backend keeps another blob under ${link}`);
    return bytes;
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

  #sourceOf(blobs: MemberQuery, blobCount: number): Source {
    return new Source(blobs, blobCount, this.#heldBlobs, this.#backend, this.#functions);
  }
}
