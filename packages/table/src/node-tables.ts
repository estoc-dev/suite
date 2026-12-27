import { encodeObject, type Link, type LinkItem, Reference, type SchemaObject } from "@estoc/object";
import { type Grouping, isGrouping, type Query, type RowsOfEachGroup } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import type { SqliteStore } from "@estoc/store";
import { joined, quoted, type Sql, sql } from "@estoc/store/sqlite";
import { ClosedSelection } from "./closed-selection.ts";
import { columnOf } from "./columns.ts";
import { tableUnder } from "./filled-tables.ts";
import { columnsPutTogetherBy } from "./groups.ts";
import { dependenciesReadOf, queryKeptByStore } from "./kept-by-store.ts";
import { isGroupAmong } from "./query-node.ts";
import type { RevisionRange, RowsNarrowed, Statement } from "./statement.ts";

type NodeRowsSchema = SchemaObject<{ readonly title: string; readonly fields: { readonly rows: LinkItem } }>;

const rebuiltRowsSchema = schema("Rebuilt Rows", { rows: link() });
const growingRowsSchema = schema("Growing Rows", { rows: link() });
const regroupedRowsSchema = schema("Regrouped Rows", { rows: link() });

export type StatementReading = (rows: Query, after: number, rowsNarrowed?: RowsNarrowed) => Statement;

export abstract class NodeTable {
  readonly definition: Link<unknown>;
  protected readonly rows: Query;
  protected readonly name: Sql;
  readonly #closureName: Sql;

  constructor(definitionSchema: NodeRowsSchema, rows: Query) {
    this.definition = encodeObject(definitionSchema, { rows: Reference.fromBlob<unknown>(rows.node.object) }).link;
    this.rows = rows;
    this.name = tableUnder(this.definition);
    this.#closureName = sql`tables.${quoted(`${this.definition} closure`)}`;
  }

  protected abstract sqlCreatingTableOf(rowsGiven: Sql): Iterable<Sql>;
  abstract sqlUpdating(statementReading: StatementReading, filledRevision: number): Iterable<Sql>;

  *sqlCreating(statementReading: StatementReading): Iterable<Sql> {
    yield sql`CREATE TABLE ${this.#closureName} (link TEXT PRIMARY KEY, bytes BLOB NOT NULL) WITHOUT ROWID`;
    yield* this.sqlKeepingClosedSelection(statementReading(this.rows, 0), (rowsGiven) =>
      this.sqlCreatingTableOf(rowsGiven),
    );
  }

  protected *sqlKeepingClosedSelection(
    statement: Statement,
    sqlKeepingRows: (rowsGiven: Sql) => Iterable<Sql>,
  ): Iterable<Sql> {
    const { closedSelection, sqlCreatingTables, sqlDroppingTables } = statement.putAsideClosedSelectionOf(
      this.rows,
      this.sqlRowsGivenIn(statement),
    );
    yield* sqlCreatingTables;
    yield* sqlKeepingRows(closedSelection.rows);
    yield sql`
      INSERT OR IGNORE INTO ${this.#closureName}
      ${closedSelection.sqlMissingBlobs}`;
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
  closedSelectionIn(
    { after, upTo }: RevisionRange,
    filledRevision: number,
    store: SqliteStore,
  ): ClosedSelection | undefined {
    return after === 0 && upTo === filledRevision
      ? new ClosedSelection(this.rows, store.blobsAtRevision(upTo), this.sqlRows, [
          sql`SELECT link, bytes FROM ${this.#closureName}`,
        ])
      : undefined;
  }
}

export class RebuiltTable extends NodeTable {
  constructor(rows: Query) {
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
  constructor(rows: Query) {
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
    return this.sqlKeepingClosedSelection(statementReading(this.rows, filledRevision), (rowsGiven) => [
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
  readonly #node: RowsOfEachGroup;

  constructor(rows: Query, node: RowsOfEachGroup) {
    super(regroupedRowsSchema, rows);
    this.#node = node;
  }

  protected sqlCreatingTableOf(rowsGiven: Sql): Iterable<Sql> {
    const indexName = sql`tables.${quoted(`${this.definition} groups`)}`;
    return [
      sql`CREATE TABLE ${this.name} AS ${rowsGiven}`,
      sql`CREATE INDEX ${indexName} ON ${quoted(this.definition)} (${keptKey})`,
    ];
  }

  sqlUpdating(statementReading: StatementReading, filledRevision: number): Iterable<Sql> {
    const { rows: rowsGrouped, field } = this.#node.grouping.node;
    const key = columnOf(field);
    const sqlKeysOfNewRows = statementReading(rowsGrouped, filledRevision).sqlReading(key);
    const statement = statementReading(this.rows, 0, {
      rows: rowsGrouped,
      condition: sql`${key} IN (${sqlKeysOfNewRows})`,
    });
    return this.sqlKeepingClosedSelection(statement, (rowsGiven) => [
      sql`DELETE FROM ${this.name} WHERE ${keptKey} IN (${sqlKeysOfNewRows})`,
      sql`INSERT INTO ${this.name} ${rowsGiven}`,
    ]);
  }

  protected override sqlRowsGivenIn(statement: Statement): Sql {
    const { grouping, membersGiven } = this.#node;
    const columns = [...this.#columns, sql`${statement.keyColumnOf(grouping)} AS ${keptKey}`];
    return statement.sqlReading(joined(columns, ", "), membersGiven);
  }

  protected override get sqlRows(): Sql {
    return sql`SELECT DISTINCT ${joined(this.#columns, ", ")} FROM ${this.name}`;
  }

  get #columns(): Sql[] {
    return columnsPutTogetherBy(this.#node, this.rows);
  }
}

/**
 * why: a row joined of two collections takes a row of each, and one given within the revisions read may be joined
 * with one given before them, so the rows given within them do not make it alone. A member and its closure are
 * given of the same blob or root, so a row joined at the links or the closure of a row, and a blob in the closure
 * of a member, take no second one.
 */
function isEachRowGivenOfOneBlobOrRoot(dependency: Query | Grouping): boolean {
  if (isGrouping(dependency)) return false;
  if (queryKeptByStore(dependency) !== undefined) return true;
  const { node } = dependency;
  switch (node.of) {
    case "input":
    case "closureOf":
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
      return node.dependencies.every(isEachRowGivenOfOneBlobOrRoot);
    case "rowsJoinedAt":
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
    case "rowsOrderedBy":
    case "rowsOfGroup":
    case "rowsOfEachGroup":
      return false;
  }
}

export const growingTableOf = (rows: Query): NodeTable | undefined =>
  isEachRowGivenOfOneBlobOrRoot(rows) ? new GrowingTable(rows) : undefined;

function isReadOfGroupAlone(dependency: Query | Grouping, grouping: Grouping): boolean {
  const { node } = dependency;
  if (node.of === "rowsOfGroup" && isGroupAmong([grouping], node.grouping)) return true;
  const dependencies = dependenciesReadOf(dependency);
  return dependencies.length > 0 && dependencies.every((each) => isReadOfGroupAlone(each, grouping));
}

/**
 * why: where the rows grouped only gain rows, and what is given of a group is read of its rows alone, the groups
 * that a new row is of are all that can give other rows than before.
 */
export function regroupedTableOf(rows: Query): NodeTable | undefined {
  const { node } = rows;
  if (node.of !== "rowsOfEachGroup") return undefined;
  const { grouping, membersGiven } = node;
  return isEachRowGivenOfOneBlobOrRoot(grouping.node.rows) && isReadOfGroupAlone(membersGiven, grouping)
    ? new RegroupedTable(rows, node)
    : undefined;
}

/** why: not a table for each query, as updating them all can take longer than working the rows out. */
export function tableOf(rows: Query): NodeTable | undefined {
  switch (rows.node.of) {
    case "rowsOfEachGroup":
      return regroupedTableOf(rows) ?? new RebuiltTable(rows);
    case "membersOf":
    case "rowsUnion":
      return growingTableOf(rows);
    default:
      return undefined;
  }
}
