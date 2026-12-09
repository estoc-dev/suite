import {
  decodeObjectAt,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  type Reader,
  type ValueMap,
} from "@estoc/object";
import {
  entrySchema,
  fieldsOrderingRows,
  fieldValueOf,
  type RowsJoinedAt,
  type RowsJoinedWhere,
  type RowsTaking,
  TakenFields,
} from "@estoc/query";
import { BlobWithClosure } from "./blob-with-closure.ts";
import { type MembersExpression, type RowsExpression, rowsLinkedAt } from "./expression.ts";
import { groupsOfRows } from "./group.ts";
import { blobsByLinkOf, takeStep, valuesByFieldOf } from "./kept-steps.ts";
import { type FunctionTable, type Mapping, mappingOf, mappingTaking } from "./mapping.ts";
import type {
  KeptObject,
  MemberQuery,
  OutcomeRowsQuery,
  OutcomesBackend,
  RowsQuery,
  Steps,
  Stretch,
} from "./outcomes-backend.ts";

export type HeldMembersQuery = Extract<MemberQuery, { readonly of: "blobs" | "listed" }>;

/**
 * why: an entry of rows joined at a link holds what its row on the left does and no more, so it is
 * taken of that row in a step that is kept, whatever rows are on the right.
 */
const entriesLinkingAt = ({ left, field }: RowsJoinedAt<RowsExpression>): RowsTaking<RowsExpression> =>
  new TakenFields(left, entrySchema, (linkField) => rowsLinkedAt(left, linkField))
    .takingLink("left")
    .takingField("right", field)
    .rowsExpression();

export class Source {
  readonly blobs: HeldMembersQuery;
  readonly #heldBlobs: Reader;
  readonly #backend: OutcomesBackend;
  readonly #functions: FunctionTable;

  /** must: `heldBlobs` gives the blobs of the file that `backend` reads. */
  constructor(blobs: HeldMembersQuery, heldBlobs: Reader, backend: OutcomesBackend, functions: FunctionTable) {
    this.blobs = blobs;
    this.#heldBlobs = heldBlobs;
    this.#backend = backend;
    this.#functions = functions;
  }

  get blobCount(): number {
    return this.blobs.of === "blobs" ? this.blobs.blobCount : this.blobs.links.size;
  }

  async objectsOf<F extends ValueMap>(rows: RowsExpression<F>): Promise<EncodedObject<F>[]> {
    return decodedRows(rows, await this.#backend.objectsOf(await this.#rowsQueryOf(rows)));
  }

  async objectsInOrder<F extends ValueMap>(
    rows: RowsExpression<F>,
    by: readonly string[],
    stretch?: Stretch,
  ): Promise<EncodedObject<F>[]> {
    const order = fieldsOrderingRows(rows.rowSchema, by);
    return decodedRows(
      rows,
      await this.#backend.rowsInOrder({ rows: await this.#rowsQueryOf(rows), by: order }, stretch),
    );
  }

  async memberCountOf(members: MembersExpression): Promise<number> {
    return this.#backend.countOf(await this.#membersQueryOf(members));
  }

  async membersOf(members: MembersExpression, stretch?: Stretch): Promise<Link<unknown>[]> {
    return this.#backend.linksOf(await this.#membersQueryOf(members), stretch);
  }

  async #membersQueryOf(members: MembersExpression): Promise<MemberQuery> {
    switch (members.of) {
      case "blobs":
        return this.blobs;
      case "linksAt":
        return { of: "linksAt", rows: await this.#rowsQueryOf(members.rows), field: members.field };
      case "results":
        return { of: "results", rows: await this.#rowsQueryOf(members.rows) };
      case "groups":
        return this.#groupsOf(members.rows, members.field);
      default:
        return this.#rowsQueryOf(members);
    }
  }

  async #rowsQueryOf(rows: RowsExpression): Promise<RowsQuery> {
    switch (rows.of) {
      case "rowsOf":
        return this.#outcomeRowsOf(rows.members, mappingOf(rows.rowSchema));
      case "rowsTaking":
        return this.#outcomeRowsOf(rows.rows, mappingTaking(rows));
      case "rowsMapped":
        return this.#outcomeRowsOf(rows.members, rows.mapping);
      case "rowsWhere": {
        const value = fieldValueOf(rows.rowSchema, rows.field, rows.value);
        return { of: "rowsWhere", rows: await this.#rowsQueryOf(rows.rows), field: rows.field, value };
      }
      case "rowsUnion": {
        const united: RowsQuery[] = [];
        for (const each of rows.rows) united.push(await this.#rowsQueryOf(each));
        return { of: "rowsUnion", rows: united };
      }
      case "rowsJoinedAt":
        return {
          of: "rowsLinkingAmong",
          rows: await this.#rowsQueryOf(entriesLinkingAt(rows)),
          field: "right",
          members: await this.#rowsQueryOf(rows.right),
        };
      case "rowsJoinedWhere":
        return this.#entriesOf(rows);
    }
  }

  /**
   * why: an entry holds the links of two rows, and which rows hold the same turns on all the rows of
   * both sides, so the entries are worked out each time they are read and are kept as the outcome of
   * no step.
   */
  async #entriesOf({ left, field, right, rightField }: RowsJoinedWhere<RowsExpression>): Promise<RowsQuery> {
    const pairs = await this.#backend.pairsHoldingSame(
      { rows: await this.#rowsQueryOf(left), field },
      { rows: await this.#rowsQueryOf(right), field: rightField },
    );
    const entries = pairs.map(([leftRow, rightRow]) =>
      encodeObject(entrySchema, { left: new LinkValue(leftRow), right: new LinkValue(rightRow) }),
    );
    await this.#backend.keepRows(
      entries.map((entry) => ({ row: entry.link, valuesByField: valuesByFieldOf(entry) })),
      blobsByLinkOf(entries),
    );
    return { of: "listed", links: new Set(entries.map(({ link }) => link)) };
  }

  /** why: the mapping is bound whether or not a step is taken, so whether a function is missing does not turn on what is kept. */
  async #outcomeRowsOf(members: MembersExpression, mapping: Mapping<ValueMap>): Promise<OutcomeRowsQuery> {
    const boundMapping = mapping.boundTo(this.#functions);
    const steps: Steps = { inputs: await this.#membersQueryOf(members), mapping: mapping.definition.link };
    for (const input of await this.#backend.inputsLackingOutcome(steps))
      await takeStep(this.#backend, steps.mapping, boundMapping, await this.#blobAt(input));
    return { of: "outcomeRows", steps };
  }

  /**
   * why: the groups are kept, with the collection object of each, beside the rows they hold, since
   * what reads a group reads its closure of what is kept and of the blobs.
   */
  async #groupsOf(rows: RowsExpression, field: string): Promise<MemberQuery> {
    const groups = groupsOfRows(await this.objectsInOrder(rows, [field]), field);
    await this.#backend.keepObjects(blobsByLinkOf(groups.flatMap(({ group, members }) => [group, members])));
    return { of: "listed", links: new Set(groups.map(({ group }) => group.link)) };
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
  { rowSchema }: RowsExpression<F>,
  rows: readonly KeptObject[],
): EncodedObject<F>[] => rows.map(({ link, bytes }) => decodeObjectAt(link, bytes, rowSchema));
