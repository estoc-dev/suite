import { decodeObjectAt, type EncodedObject, type Link, linkOf, type Reader, type ValueMap } from "@estoc/object";
import { BlobWithClosure } from "./blob-with-closure.ts";
import type { Derivation, Expression, RowsExpression } from "./collection.ts";
import { groupsOfRows } from "./group.ts";
import { blobsByLinkOf, takeStep } from "./kept-steps.ts";
import type { FunctionTable } from "./mapping.ts";
import type { KeptObject, MemberQuery, OutcomeRowsQuery, OutcomesBackend, Steps, Stretch } from "./outcomes-backend.ts";

export interface MemberBlobs {
  readonly blobCount: number;
  get(link: Link<unknown>): Promise<Uint8Array | undefined>;
}

export class Source {
  readonly blobs: MemberQuery;
  readonly blobCount: number;
  readonly #memberBlobs: MemberBlobs;
  readonly #heldBlobs: Reader;
  readonly #backend: OutcomesBackend;
  readonly #functions: FunctionTable;

  /**
   * must: `blobs` gives the links that `memberBlobs` gives blobs for, and `heldBlobs` gives the blobs
   * of the file that `backend` reads.
   */
  constructor(
    blobs: MemberQuery,
    memberBlobs: MemberBlobs,
    heldBlobs: Reader,
    backend: OutcomesBackend,
    functions: FunctionTable,
  ) {
    this.blobs = blobs;
    this.blobCount = memberBlobs.blobCount;
    this.#memberBlobs = memberBlobs;
    this.#heldBlobs = heldBlobs;
    this.#backend = backend;
    this.#functions = functions;
  }

  /** why: the mapping is bound whether or not a step is taken, so whether a function is missing does not turn on what is kept. */
  async outcomeRowsOf<F extends ValueMap>({ collection, mapping }: Derivation<F>): Promise<OutcomeRowsQuery> {
    const boundMapping = mapping.boundTo(this.#functions);
    const steps: Steps = { inputs: await collection.membersIn(this), mapping: mapping.definition.link };
    for (const input of await this.#backend.inputsLackingOutcome(steps))
      await takeStep(this.#backend, steps.mapping, boundMapping, await this.#blobAt(input));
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

  get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    return this.#memberBlobs.get(link);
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
