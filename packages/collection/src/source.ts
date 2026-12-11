import {
  decodeObjectAt,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  memberOf,
  type Reader,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import {
  ascending,
  BlobWithClosure,
  entrySchema,
  type FunctionTable,
  leftJoinedEntrySchema,
  type OrderedRowData,
  orderedRowSchema,
  orderingOf,
  placedBlobSchema,
  type RowsJoinedWhere,
  type RowsLeftJoinedWhere,
  type RowsOfEachGroup,
  type RowsOfGroup,
  type RowsOrderedBy,
  rowsInIndexOrder,
} from "@estoc/query";
import { expressionOf, type MembersRead, type RowsRead, rowsExpressionOf } from "./collection.ts";
import {
  type LinksRead,
  type MembersExpression,
  membersReadWithin,
  type RowsExpression,
  refuseGroupOutside,
  requireEachGroupAtHand,
} from "./expression.ts";
import { fieldValueOf } from "./field-value.ts";
import { groupsOfRows } from "./group.ts";
import { blobsByLinkOf, takeStep, valuesByFieldOf } from "./kept-steps.ts";
import {
  type Mapping,
  mappingOf,
  mappingOfEntries,
  mappingOfIndex,
  mappingOfItems,
  mappingOfLinks,
  mappingOfSizedBlobs,
  mappingTaking,
  sizedBlobSchema,
} from "./mapping.ts";
import {
  type KeptObject,
  type ListedQuery,
  type MemberQuery,
  type OutcomeRowsQuery,
  type OutcomesBackend,
  type RowsQuery,
  type Steps,
  Stretch,
} from "./outcomes-backend.ts";

export type HeldMembersQuery = Extract<MemberQuery, { readonly of: "blobs" | "listed" }>;

interface IndexRange {
  readonly start: number;
  readonly end: number;
}

/**
 * - why: the rows of a group stand for those of whichever group is read, so they are told as what is
 *   given of that group is read.
 * - why: what is worked out of an expression is kept to the end of the read and no longer, so a read
 *   that fails leaves none of it to the next.
 * - why: what is given of a group is read with nothing worked out, as what an expression gives there
 *   may turn on the rows of the group.
 */
class ReadAtHand {
  readonly #groups: ReadonlyMap<RowsOfGroup<RowsExpression>, ListedQuery>;
  readonly #queries = new Map<RowsExpression, Promise<RowsQuery>>();

  constructor(groups: ReadonlyMap<RowsOfGroup<RowsExpression>, ListedQuery> = new Map()) {
    this.#groups = groups;
  }

  rowsOfGroup(group: RowsOfGroup<RowsExpression>): ListedQuery | undefined {
    return this.#groups.get(group);
  }

  readingGroup(group: RowsOfGroup<RowsExpression>, rows: ListedQuery): ReadAtHand {
    return new ReadAtHand(new Map([...this.#groups, [group, rows]]));
  }

  queryOf(rows: RowsExpression, workOut: () => Promise<RowsQuery>): Promise<RowsQuery> {
    const known = this.#queries.get(rows);
    if (known !== undefined) return known;
    const query = workOut();
    this.#queries.set(rows, query);
    return query;
  }
}

export class Source {
  readonly #blobs: HeldMembersQuery;
  readonly #heldBlobs: Reader;
  readonly #backend: OutcomesBackend;
  readonly #functions: FunctionTable;

  /** must: `heldBlobs` gives the blobs of the file that `backend` reads. */
  constructor(blobs: HeldMembersQuery, heldBlobs: Reader, backend: OutcomesBackend, functions: FunctionTable) {
    this.#blobs = blobs;
    this.#heldBlobs = heldBlobs;
    this.#backend = backend;
    this.#functions = functions;
  }

  get blobCount(): number {
    return this.#blobs.of === "blobs" ? this.#blobs.blobCount : this.#blobs.links.size;
  }

  /**
   * must: the order the rows come in is no part of what a collection gives; ask for one with
   * `orderedBy`, which gives each row its index.
   */
  async rowsOf<F extends ValueMap>(rows: RowsRead<F>): Promise<EncodedObject<F>[]> {
    return this.#objectsOf(this.#readable(rowsExpressionOf(rows)), new ReadAtHand());
  }

  /**
   * why: the rows that ordered rows link to are read of what is kept, with no step taken on them, since
   * a row is kept as the object its link leads to, and the store holds one only where it was written there.
   */
  async rowsInOrderOf<F extends ValueMap>(orderedRows: RowsRead<OrderedRowData<F>>): Promise<EncodedObject<F>[]> {
    const expression = this.#readable(rowsExpressionOf(orderedRows));
    // why: the compiler is told what an ordered row links to, and the expression is asked which schema that is.
    const rowSchema = orderingOf(expression).rows.rowSchema as Schema<ValueMap> as Schema<F>;
    const links = rowsInIndexOrder(await this.#objectsOf(expression, new ReadAtHand())).map(
      ({ data }) => data.row.link,
    );
    return decodedRows(rowSchema, await this.#backend.objectsOf({ of: "listed", links: new Set(links) }));
  }

  async memberCountOf<F extends ValueMap>(members: MembersRead<F>): Promise<number> {
    return this.#backend.countOf(await this.#membersQueryOf(this.#readable(expressionOf(members)), new ReadAtHand()));
  }

  /** must: of rows, the order the members come in is no part of what a collection gives, as with `rowsOf`. */
  async membersOf<F extends ValueMap>(members: MembersRead<F>, stretch?: Stretch): Promise<Link<unknown>[]> {
    return this.#backend.linksOf(
      await this.#membersQueryOf(this.#readable(expressionOf(members)), new ReadAtHand()),
      stretch,
    );
  }

  /**
   * why: asked of the whole expression before any of it is read, since what is given of each group is
   * read where there is a group alone, and whether it can be read does not turn on what is kept.
   */
  #readable<E extends MembersExpression>(members: E): E {
    requireEachGroupAtHand(members);
    for (const read of membersReadWithin(members)) {
      if (read.of === "rowsOfFunction") mappingOfIndex(read).boundTo(this.#functions);
      if (read.of === "placedBlobs") this.#blobsOfSnapshot();
    }
    return members;
  }

  #blobsOfSnapshot(): Extract<HeldMembersQuery, { readonly of: "blobs" }> {
    const blobs = this.#blobs;
    if (blobs.of === "listed")
      throw new Error("a place is that of a blob in the store, and the members of a Collection are given none");
    return blobs;
  }

  async #objectsOf<F extends ValueMap>(rows: RowsExpression<F>, read: ReadAtHand): Promise<EncodedObject<F>[]> {
    return decodedRows(rows.rowSchema, await this.#backend.objectsOf(await this.#rowsQueryOf(rows, read)));
  }

  async #objectsInOrderOf<F extends ValueMap>(
    rows: RowsExpression<F>,
    field: string,
    read: ReadAtHand,
  ): Promise<EncodedObject<F>[]> {
    const order = { rows: await this.#rowsQueryOf(rows, read), by: [ascending(field)] };
    return decodedRows(rows.rowSchema, await this.#backend.rowsInOrder(order));
  }

  async #membersQueryOf(members: MembersExpression, read: ReadAtHand): Promise<MemberQuery> {
    switch (members.of) {
      case "blobs":
        return this.#blobs;
      case "linksAt":
        return { of: "linksAt", rows: await this.#rowsQueryOf(members.rows, read), field: members.field };
      case "results":
        return { of: "results", rows: await this.#rowsQueryOf(members.rows, read) };
      case "groups":
        return this.#groupsOf(members.rows, members.field, read);
      default:
        return this.#rowsQueryOf(members, read);
    }
  }

  /** why: the links of the blobs held are those of the blobs, so they are read with no row of Link made. */
  async #linksQueryOf(links: LinksRead, read: ReadAtHand): Promise<MemberQuery> {
    if (links.of === "linksOfMembers") return this.#membersQueryOf(links.members, read);
    if (links.of === "heldBlobs") return this.#blobs;
    return { of: "linksAt", rows: await this.#rowsQueryOf(links, read), field: "link" };
  }

  #rowsQueryOf(rows: RowsExpression, read: ReadAtHand): Promise<RowsQuery> {
    return read.queryOf(rows, () => this.#rowsQueryWorkedOutOf(rows, read));
  }

  async #rowsQueryWorkedOutOf(rows: RowsExpression, read: ReadAtHand): Promise<RowsQuery> {
    switch (rows.of) {
      case "heldBlobs":
        return this.#outcomeRowsOf(this.#blobs, mappingOfLinks);
      case "placedBlobs":
        return this.#placedBlobs();
      case "rowsOf":
        return this.#outcomeRowsOf(await this.#linksQueryOf(rows.links, read), mappingOf(rows.rowSchema));
      case "rowsTaking":
        return this.#outcomeRowsOf(await this.#rowsQueryOf(rows.rows, read), mappingTaking(rows));
      case "rowsOfFunction":
      case "rowsOfObjects":
        return this.#outcomeRowsOf(await this.#linksQueryOf(rows.links, read), mappingOfIndex(rows));
      case "rowsWhere": {
        const value = fieldValueOf(rows.rowSchema, rows.field, rows.value);
        return { of: "rowsWhere", rows: await this.#rowsQueryOf(rows.rows, read), field: rows.field, value };
      }
      case "rowsUnion": {
        const united: RowsQuery[] = [];
        for (const each of rows.rows) united.push(await this.#rowsQueryOf(each, read));
        return { of: "rowsUnion", rows: united };
      }
      case "rowsJoinedAt": {
        const { left, field, right } = rows;
        const entries = mappingOfEntries(left.rowSchema, field, "itself");
        return {
          of: "rowsLinkingAmong",
          rows: await this.#outcomeRowsOf(await this.#rowsQueryOf(left, read), entries),
          field: "right",
          members: await this.#rowsQueryOf(right, read),
        };
      }
      case "rowsReached": {
        const { left, field, reach } = rows;
        return this.#outcomeRowsOf(await this.#rowsQueryOf(left, read), mappingOfEntries(left.rowSchema, field, reach));
      }
      case "rowsJoinedWhere":
      case "rowsLeftJoinedWhere":
        return this.#entriesOf(rows, read);
      case "rowsOrderedBy":
        return this.#orderedRowsOf(rows, read);
      case "rowsOfItemsAt":
        return this.#outcomeRowsOf(await this.#rowsQueryOf(rows.rows, read), mappingOfItems(rows));
      case "rowsWithin": {
        const { rows: compared, field, start, end } = rows;
        // why: the ordered rows are made as they are read, so a part of an order is worked out as that
        // part alone. Made of the whole order first, they would be as many as the rows for each part read.
        if (compared.of === "rowsOrderedBy" && field === "index")
          return this.#orderedRowsOf(compared, read, { start, end });
        return { of: "rowsWithin", rows: await this.#rowsQueryOf(compared, read), field, start, end };
      }
      case "rowsAtMost": {
        const { field, boundField } = rows;
        return { of: "rowsAtMost", rows: await this.#rowsQueryOf(rows.rows, read), field, boundField };
      }
      case "rowsLacking":
        return { of: "rowsLacking", rows: await this.#rowsQueryOf(rows.rows, read), field: rows.field };
      case "rowsOfGroup":
        return read.rowsOfGroup(rows) ?? refuseGroupOutside(rows);
      case "rowsOfEachGroup":
        return this.#rowsGivenOfEachGroup(rows, read);
    }
  }

  /** why: the rows given are listed, since a statement puts together fewer parts than there may be groups. */
  async #rowsGivenOfEachGroup(
    { group, rows }: RowsOfEachGroup<RowsExpression>,
    read: ReadAtHand,
  ): Promise<ListedQuery> {
    const linksByKey = new Map<unknown, Set<Link<unknown>>>();
    for (const { link, data } of await this.#objectsOf(group.rows, read)) {
      const key = memberOf(data, group.field);
      const keyTold = key instanceof LinkValue ? key.link : key;
      linksByKey.set(keyTold, (linksByKey.get(keyTold) ?? new Set()).add(link));
    }
    const given = new Set<Link<unknown>>();
    for (const links of linksByKey.values()) {
      const rowsOfGroup: ListedQuery = { of: "listed", links };
      const rowsGiven = await this.#rowsQueryOf(rows, read.readingGroup(group, rowsOfGroup));
      for (const link of await this.#backend.linksOf(rowsGiven)) given.add(link);
    }
    return { of: "listed", links: given };
  }

  async #outcomeRowsOf(inputs: MemberQuery, mapping: Mapping<ValueMap>): Promise<OutcomeRowsQuery> {
    const boundMapping = mapping.boundTo(this.#functions);
    const steps: Steps = { inputs, mapping: mapping.definition.link };
    for (const input of await this.#backend.inputsLackingOutcome(steps))
      await takeStep(this.#backend, steps.mapping, boundMapping, await this.#blobAt(input));
    return { of: "outcomeRows", steps };
  }

  /**
   * why: an ordered row holds the index of its row among the rows of the source, so it is worked out
   * each time the rows are read, as a group is. It is kept with what it holds as the outcome of no
   * step, since a step is taken on one blob and reads its closure, and an index is told by no one row.
   */
  async #orderedRowsOf(
    { rows, by }: RowsOrderedBy<RowsExpression>,
    read: ReadAtHand,
    within?: IndexRange,
  ): Promise<ListedQuery> {
    const first = Math.max(within?.start ?? 0, 0);
    const stretch = within === undefined ? undefined : new Stretch(first, Math.max(within.end - first, 0));
    const order = { rows: await this.#rowsQueryOf(rows, read), by };
    const orderedRows = (await this.#backend.rowsInOrder(order, stretch)).map(({ link }, at) =>
      encodeObject(orderedRowSchema, { index: first + at, row: new LinkValue(link) }),
    );
    return this.#rowsListed(orderedRows);
  }

  /**
   * why: a place is told by the store and by no one blob, so the rows are worked out each time they are
   * read, as ordered rows are, and kept as the outcome of no step.
   */
  async #placedBlobs(): Promise<ListedQuery> {
    const blobs = this.#blobsOfSnapshot();
    const sizedBlobs = await this.#outcomeRowsOf(blobs, mappingOfSizedBlobs);
    const placeOf = new Map((await this.#backend.linksOf(blobs)).map((blob, at) => [blob, at + 1]));
    const placedBlobs = decodedRows(sizedBlobSchema, await this.#backend.objectsOf(sizedBlobs)).map(({ data }) => {
      const place = placeOf.get(data.blob.link);
      if (place === undefined)
        throw new Error(`a step gave a row of ${data.blob.link}, which is none of the blobs read`);
      return encodeObject(placedBlobSchema, { ...data, place });
    });
    return this.#rowsListed(placedBlobs);
  }

  /**
   * why: which rows hold the same turns on all the rows of both sides, so the entries are worked out
   * each time they are read and are kept as the outcome of no step.
   */
  async #entriesOf(
    joined: RowsJoinedWhere<RowsExpression, RowsExpression> | RowsLeftJoinedWhere<RowsExpression, RowsExpression>,
    read: ReadAtHand,
  ): Promise<ListedQuery> {
    const { same } = joined;
    const [left, right] = [await this.#rowsQueryOf(joined.left, read), await this.#rowsQueryOf(joined.right, read)];
    if (joined.of === "rowsJoinedWhere") {
      const sides = await this.#backend.sidesHoldingSame(left, right, same);
      return this.#rowsListed(
        sides.map(([leftRow, rightRow]) =>
          encodeObject(entrySchema, { left: linkTo(leftRow), right: linkTo(rightRow) }),
        ),
      );
    }
    const sides = await this.#backend.sidesLeftJoinedHoldingSame(left, right, same);
    return this.#rowsListed(
      sides.map(([leftRow, rightRow]) =>
        encodeObject(
          leftJoinedEntrySchema,
          rightRow === undefined ? { left: linkTo(leftRow) } : { left: linkTo(leftRow), right: linkTo(rightRow) },
        ),
      ),
    );
  }

  async #rowsListed(rows: readonly EncodedObject[]): Promise<ListedQuery> {
    await this.#backend.keepRows(
      rows.map((row) => ({ row: row.link, valuesByField: valuesByFieldOf(row) })),
      blobsByLinkOf(rows),
    );
    return { of: "listed", links: new Set(rows.map(({ link }) => link)) };
  }

  /**
   * why: the groups are kept, with the collection object of each, beside the rows they hold, since
   * what reads a group reads its closure of what is kept and of the blobs.
   */
  async #groupsOf(rows: RowsExpression, field: string, read: ReadAtHand): Promise<MemberQuery> {
    const groups = groupsOfRows(await this.#objectsInOrderOf(rows, field, read), field);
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

const linkTo = (link: Link<unknown>): LinkValue<unknown> => new LinkValue(link);

const decodedRows = <F extends ValueMap>(rowSchema: Schema<F>, rows: readonly KeptObject[]): EncodedObject<F>[] =>
  rows.map(({ link, bytes }) => decodeObjectAt(link, bytes, rowSchema));
