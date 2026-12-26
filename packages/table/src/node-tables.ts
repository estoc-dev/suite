import { encodeObject, type Link, type LinkItem, Reference, type SchemaObject } from "@estoc/object";
import { type Blobs, type Grouping, isGrouping, type RowsOfEachGroup } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import type { SqliteStore } from "@estoc/store";
import { joined, quoted, type Sql, sql } from "@estoc/store/sqlite";
import { ClosedCollection } from "./closed-collection.ts";
import { isGroupAmong } from "./collection-query.ts";
import { columnOf } from "./columns.ts";
import { tableUnder } from "./filled-tables.ts";
import { columnsPutTogetherBy } from "./groups.ts";
import { collectionKeptByStore, dependenciesReadOf } from "./kept-by-store.ts";
import { refusalOfBinding, refusalOfClosure } from "./members-given.ts";
import type { RevisionRange, RowsNarrowed, Statement } from "./statement.ts";

type NodeRowsSchema = SchemaObject<{ readonly title: string; readonly fields: { readonly rows: LinkItem } }>;

const rebuiltRowsSchema = schema("Rebuilt Rows", { rows: link() });
const growingRowsSchema = schema("Growing Rows", { rows: link() });
const regroupedRowsSchema = schema("Regrouped Rows", { rows: link() });

export type StatementReading = (rows: Blobs, after: number, rowsNarrowed?: RowsNarrowed) => Statement;

export abstract class NodeTable {
  readonly definition: Link<unknown>;
  protected readonly rows: Blobs;
  protected readonly name: Sql;
  readonly #closureName: Sql;

  constructor(definitionSchema: NodeRowsSchema, rows: Blobs) {
    this.definition = encodeObject(definitionSchema, { rows: Reference.fromBlob<unknown>(rows.query.object) }).link;
    this.rows = rows;
    this.name = tableUnder(this.definition);
    this.#closureName = sql`tables.${quoted(`${this.definition} closure`)}`;
  }

  protected abstract sqlCreatingTableOf(rowsGiven: Sql): Iterable<Sql>;
  abstract sqlUpdating(statementReading: StatementReading, filledRevision: number): Iterable<Sql>;

  *sqlCreating(statementReading: StatementReading): Iterable<Sql> {
    yield sql`CREATE TABLE ${this.#closureName} (link TEXT PRIMARY KEY, bytes BLOB NOT NULL) WITHOUT ROWID`;
    yield* this.sqlKeepingClosedCollection(statementReading(this.rows, 0), (rowsGiven) =>
      this.sqlCreatingTableOf(rowsGiven),
    );
  }

  protected *sqlKeepingClosedCollection(
    statement: Statement,
    sqlKeepingRows: (rowsGiven: Sql) => Iterable<Sql>,
  ): Iterable<Sql> {
    const { closedCollection, sqlCreatingTables, sqlDroppingTables } = statement.putAsideClosedCollectionOf(
      this.rows,
      this.sqlRowsGivenIn(statement),
    );
    yield* sqlCreatingTables;
    yield* sqlKeepingRows(closedCollection.rows);
    yield sql`
      INSERT OR IGNORE INTO ${this.#closureName}
      ${closedCollection.sqlMissingBlobs}`;
    yield* sqlDroppingTables;
  }

  protected sqlRowsGivenIn(statement: Statement): Sql {
    return statement.sqlReading(sql`*`);
  }

  protected get sqlDropping(): Sql[] {
    return [this.name, this.#closureName].map((name) => sql`DROP TABLE ${name}`);
  }

  protected get sqlRows(): Sql {
    return sql`SELECT * FROM ${this.name}`;
  }

  /**
   * why: the table does not keep the revision that each row is given at, so it gives the rows of every revision up
   * to the one it is filled to, or none.
   */
  closedCollectionIn(
    { after, upTo }: RevisionRange,
    filledRevision: number,
    store: SqliteStore,
  ): ClosedCollection | undefined {
    return after === 0 && upTo === filledRevision
      ? new ClosedCollection(this.rows, store.blobsAtRevision(upTo), this.sqlRows, [
          sql`SELECT link, bytes FROM ${this.#closureName}`,
        ])
      : undefined;
  }
}

export class RebuiltTable extends NodeTable {
  constructor(rows: Blobs) {
    super(rebuiltRowsSchema, rows);
  }

  protected sqlCreatingTableOf(rowsGiven: Sql): Iterable<Sql> {
    return [sql`CREATE TABLE ${this.name} AS ${rowsGiven}`];
  }

  sqlUpdating(statementReading: StatementReading): Iterable<Sql> {
    return [...this.sqlDropping, ...this.sqlCreating(statementReading)];
  }
}

class GrowingTable extends NodeTable {
  constructor(rows: Blobs) {
    super(growingRowsSchema, rows);
  }

  protected sqlCreatingTableOf(rowsGiven: Sql): Iterable<Sql> {
    const indexName = sql`tables.${quoted(`${this.definition} links`)}`;
    return [
      sql`CREATE TABLE ${this.name} AS ${rowsGiven}`,
      sql`CREATE UNIQUE INDEX ${indexName} ON ${quoted(this.definition)} (${columnOf()})`,
    ];
  }

  sqlUpdating(statementReading: StatementReading, filledRevision: number): Iterable<Sql> {
    return this.sqlKeepingClosedCollection(statementReading(this.rows, filledRevision), (rowsGiven) => [
      sql`INSERT OR IGNORE INTO ${this.name} ${rowsGiven}`,
    ]);
  }
}

const keptKey = quoted("group");

/**
 * - why: a row is kept once for each group that gives it, beside the key of the group, so that the rows of a group
 *   are replaced and those that another group gives as well are left.
 * - why: the blobs that close a row replaced are left, as they may close the row of another group, and what reads
 *   them goes by the links of the rows that it reads.
 */
class RegroupedTable extends NodeTable {
  readonly #query: RowsOfEachGroup;

  constructor(rows: Blobs, query: RowsOfEachGroup) {
    super(regroupedRowsSchema, rows);
    this.#query = query;
  }

  protected sqlCreatingTableOf(rowsGiven: Sql): Iterable<Sql> {
    const indexName = sql`tables.${quoted(`${this.definition} groups`)}`;
    return [
      sql`CREATE TABLE ${this.name} AS ${rowsGiven}`,
      sql`CREATE INDEX ${indexName} ON ${quoted(this.definition)} (${keptKey})`,
    ];
  }

  sqlUpdating(statementReading: StatementReading, filledRevision: number): Iterable<Sql> {
    const { rows: rowsGrouped, field } = this.#query.grouping.query;
    const key = columnOf(field);
    const sqlKeysOfNewRows = statementReading(rowsGrouped, filledRevision).sqlReading(key);
    const statement = statementReading(this.rows, 0, {
      rows: rowsGrouped,
      condition: sql`${key} IN (${sqlKeysOfNewRows})`,
    });
    return this.sqlKeepingClosedCollection(statement, (rowsGiven) => [
      sql`DELETE FROM ${this.name} WHERE ${keptKey} IN (${sqlKeysOfNewRows})`,
      sql`INSERT INTO ${this.name} ${rowsGiven}`,
    ]);
  }

  protected override sqlRowsGivenIn(statement: Statement): Sql {
    const { grouping, membersGiven } = this.#query;
    const columns = [...this.#columns, sql`${statement.keyColumnOf(grouping)} AS ${keptKey}`];
    return statement.sqlReading(joined(columns, ", "), membersGiven);
  }

  protected override get sqlRows(): Sql {
    return sql`SELECT DISTINCT ${joined(this.#columns, ", ")} FROM ${this.name}`;
  }

  get #columns(): Sql[] {
    return columnsPutTogetherBy(this.#query, this.rows);
  }
}

/**
 * why: a row joined of two collections takes a row of each, and one given within the revisions read may be joined
 * with one given before them, so the rows given within them do not make it alone. A row joined at the links or
 * the closure of a row takes that row and its closure alone, which the store holds from the revision that the
 * row is given at.
 */
function isEachRowGivenOfOneBlobOrRoot(dependency: Blobs | Grouping): boolean {
  if (isGrouping(dependency)) return false;
  if (collectionKeptByStore(dependency) !== undefined) return true;
  const { query } = dependency;
  switch (query.of) {
    case "input":
    case "membersOf":
    case "rowsOfFunction":
    case "linkRows":
    case "membersLinkedAt":
    case "rowsTaking":
    case "rowsUnion":
    case "rowsUnnestedAt":
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return query.dependencies.every(isEachRowGivenOfOneBlobOrRoot);
    case "rowsJoinedAt":
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
    case "rowsOrderedBy":
    case "rowsOfGroup":
    case "rowsOfEachGroup":
      return false;
    case "closureOf":
      throw refusalOfClosure();
    case "membersBoundTo":
      throw refusalOfBinding();
  }
}

export const growingTableOf = (rows: Blobs): NodeTable | undefined =>
  isEachRowGivenOfOneBlobOrRoot(rows) ? new GrowingTable(rows) : undefined;

function isReadOfGroupAlone(dependency: Blobs | Grouping, grouping: Grouping): boolean {
  const { query } = dependency;
  if (query.of === "rowsOfGroup" && isGroupAmong([grouping], query.grouping)) return true;
  const dependencies = dependenciesReadOf(dependency);
  return dependencies.length > 0 && dependencies.every((each) => isReadOfGroupAlone(each, grouping));
}

/**
 * why: where the rows grouped only gain rows, and what is given of a group is read of its rows alone, the groups
 * that a new row is of are all that can give other rows than before.
 */
export function regroupedTableOf(rows: Blobs): NodeTable | undefined {
  const { query } = rows;
  if (query.of !== "rowsOfEachGroup") return undefined;
  const { grouping, membersGiven } = query;
  return isEachRowGivenOfOneBlobOrRoot(grouping.query.rows) && isReadOfGroupAlone(membersGiven, grouping)
    ? new RegroupedTable(rows, query)
    : undefined;
}

/** why: not a table for each collection, as updating them all can take longer than working the rows out. */
export function tableOf(rows: Blobs): NodeTable | undefined {
  switch (rows.query.of) {
    case "rowsOfEachGroup":
      return regroupedTableOf(rows) ?? new RebuiltTable(rows);
    case "membersOf":
    case "rowsUnion":
      return growingTableOf(rows);
    default:
      return undefined;
  }
}
