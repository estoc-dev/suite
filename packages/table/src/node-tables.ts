import { encodeObject, type Link, type LinkItem, Reference, type SchemaObject } from "@estoc/object";
import { type Blobs, type Grouping, isGrouping, type RowsOfEachGroup } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { joined, quoted, type Sql, sql } from "@estoc/store/sqlite";
import type { ClosedRows } from "./closed-rows.ts";
import { isGroupAmong } from "./collection-query.ts";
import { columnOf } from "./columns.ts";
import { tableUnder } from "./filled-tables.ts";
import { linksToRowsGiven } from "./followed-links.ts";
import { columnsPutTogetherBy } from "./groups.ts";
import { sqlMissingBlobs } from "./missing-blobs.ts";
import type { RevisionRange, RowsNarrowed, Statement } from "./statement.ts";

type NodeRowsSchema = SchemaObject<{ readonly title: string; readonly fields: { readonly rows: LinkItem } }>;

const rebuiltRowsSchema = schema("Rebuilt Rows", { rows: link() });
const growingRowsSchema = schema("Growing Rows", { rows: link() });
const regroupedRowsSchema = schema("Regrouped Rows", { rows: link() });

export type StatementReading = (rows: Blobs, blobsAfter: number, rowsNarrowed?: RowsNarrowed) => Statement;

export abstract class NodeTable {
  readonly definition: Link<unknown>;
  protected readonly rows: Blobs;
  protected readonly name: Sql;
  readonly #closureName: Sql | undefined;

  constructor(definitionSchema: NodeRowsSchema, rows: Blobs) {
    this.definition = encodeObject(definitionSchema, { rows: Reference.fromBlob<unknown>(rows.query.object) }).link;
    this.rows = rows;
    this.name = tableUnder(this.definition);
    this.#closureName = linksToRowsGiven(rows) ? sql`tables.${quoted(`${this.definition} closure`)}` : undefined;
  }

  protected abstract sqlCreatingRows(statement: Statement): Iterable<Sql>;
  /** must: give `sqlKeepingClosures` of the statement that gives the rows that the table gains. */
  abstract sqlUpdating(statementReading: StatementReading, filledRevision: number): Iterable<Sql>;

  *sqlCreating(statementReading: StatementReading): Iterable<Sql> {
    const statement = statementReading(this.rows, 0);
    yield* this.sqlCreatingRows(statement);
    if (this.#closureName !== undefined)
      yield sql`CREATE TABLE ${this.#closureName} (link TEXT PRIMARY KEY, bytes BLOB NOT NULL) WITHOUT ROWID`;
    yield* this.sqlKeepingClosures(statement);
  }

  protected *sqlKeepingClosures(statement: Statement): Iterable<Sql> {
    if (this.#closureName === undefined) return;
    const { closedRows, sqlCreatingTables, sqlDroppingTables } = statement.putAsideClosedRowsOf(this.rows);
    yield* sqlCreatingTables;
    yield sql`
      INSERT OR IGNORE INTO ${this.#closureName}
      ${sqlMissingBlobs(this.rows, closedRows, statement.revisions.upTo)}`;
    yield* sqlDroppingTables;
  }

  protected get sqlDropping(): Sql[] {
    const names = this.#closureName === undefined ? [this.name] : [this.name, this.#closureName];
    return names.map((name) => sql`DROP TABLE ${name}`);
  }

  protected get sqlRows(): Sql {
    return sql`SELECT * FROM ${this.name}`;
  }

  get #blobsKept(): Sql[] {
    return this.#closureName === undefined ? [] : [sql`SELECT link, bytes FROM ${this.#closureName}`];
  }

  /** why: the table does not tell which blobs a row is given of, so it gives the rows of all of them or of none. */
  closedRowsIn({ after, upTo }: RevisionRange, filledRevision: number): ClosedRows | undefined {
    return after === 0 && upTo === filledRevision ? { rows: this.sqlRows, blobs: this.#blobsKept } : undefined;
  }
}

export class RebuiltTable extends NodeTable {
  constructor(rows: Blobs) {
    super(rebuiltRowsSchema, rows);
  }

  protected sqlCreatingRows(statement: Statement): Iterable<Sql> {
    return [sql`CREATE TABLE ${this.name} AS ${statement.sqlReading(sql`*`)}`];
  }

  sqlUpdating(statementReading: StatementReading): Iterable<Sql> {
    return [...this.sqlDropping, ...this.sqlCreating(statementReading)];
  }
}

class GrowingTable extends NodeTable {
  constructor(rows: Blobs) {
    super(growingRowsSchema, rows);
  }

  protected sqlCreatingRows(statement: Statement): Iterable<Sql> {
    const indexName = sql`tables.${quoted(`${this.definition} links`)}`;
    return [
      sql`CREATE TABLE ${this.name} AS ${statement.sqlReading(sql`*`)}`,
      sql`CREATE UNIQUE INDEX ${indexName} ON ${quoted(this.definition)} (${columnOf()})`,
    ];
  }

  sqlUpdating(statementReading: StatementReading, filledRevision: number): Iterable<Sql> {
    const statement = statementReading(this.rows, filledRevision);
    return [
      sql`INSERT OR IGNORE INTO ${this.name} ${statement.sqlReading(sql`*`)}`,
      ...this.sqlKeepingClosures(statement),
    ];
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

  protected sqlCreatingRows(statement: Statement): Iterable<Sql> {
    const indexName = sql`tables.${quoted(`${this.definition} groups`)}`;
    return [
      sql`CREATE TABLE ${this.name} AS ${this.#sqlRowsGivenIn(statement)}`,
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
    return [
      sql`DELETE FROM ${this.name} WHERE ${keptKey} IN (${sqlKeysOfNewRows})`,
      sql`INSERT INTO ${this.name} ${this.#sqlRowsGivenIn(statement)}`,
      ...this.sqlKeepingClosures(statement),
    ];
  }

  #sqlRowsGivenIn(statement: Statement): Sql {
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
 * why: a row joined of two collections is given of a blob on each side, and the one on the left may be put after
 * the one on the right. Rows joined at the links or the closure of a row are given of the blob of that row alone,
 * as what a blob links to is put no later than it.
 */
function isEachRowGivenOfOneBlob(dependency: Blobs | Grouping): boolean {
  if (isGrouping(dependency)) return false;
  const { query } = dependency;
  switch (query.of) {
    case "heldBlobs":
    case "committedBlobs":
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
      return query.dependencies.every(isEachRowGivenOfOneBlob);
    case "rowsJoinedAt":
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
    case "rowsOrderedBy":
    case "rowsOfGroup":
    case "rowsOfEachGroup":
      return false;
  }
}

export const growingTableOf = (rows: Blobs): NodeTable | undefined =>
  isEachRowGivenOfOneBlob(rows) ? new GrowingTable(rows) : undefined;

function isReadOfGroupAlone(dependency: Blobs | Grouping, grouping: Grouping): boolean {
  const { query } = dependency;
  if (query.of === "rowsOfGroup" && isGroupAmong([grouping], query.grouping)) return true;
  const { dependencies } = query;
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
  return isEachRowGivenOfOneBlob(grouping.query.rows) && isReadOfGroupAlone(membersGiven, grouping)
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
