import { encodeObject, type Link, LinkValue } from "@estoc/object";
import { type Blobs, type Grouping, isGrouping } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { quoted, type Sql, sql } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { tableUnder } from "./filled-tables.ts";
import type { RevisionRange } from "./statement.ts";

const rebuiltRowsSchema = schema("Rebuilt Rows", { rows: link() });
const growingRowsSchema = schema("Growing Rows", { rows: link() });

export abstract class NodeTable {
  readonly definition: Link<unknown>;
  protected readonly name: Sql;

  constructor(definitionSchema: typeof rebuiltRowsSchema, { query }: Blobs) {
    this.definition = encodeObject(definitionSchema, { rows: new LinkValue(query.object.link) }).link;
    this.name = tableUnder(this.definition);
  }

  abstract sqlUpdating(
    sqlRowsOfBlobsAfter: (revision: number) => Sql,
    filledRevision: number | undefined,
  ): Iterable<Sql>;

  /** why: the table does not tell which blobs a row is given of, so it gives the rows of all of them or of none. */
  sqlRowsIn({ after, upTo }: RevisionRange, filledRevision: number): Sql | undefined {
    return after === 0 && upTo === filledRevision ? sql`SELECT * FROM ${this.name}` : undefined;
  }
}

export class RebuiltTable extends NodeTable {
  constructor(rows: Blobs) {
    super(rebuiltRowsSchema, rows);
  }

  sqlUpdating(sqlRowsOfBlobsAfter: (revision: number) => Sql): Iterable<Sql> {
    return [sql`DROP TABLE IF EXISTS ${this.name}`, sql`CREATE TABLE ${this.name} AS ${sqlRowsOfBlobsAfter(0)}`];
  }
}

class GrowingTable extends NodeTable {
  constructor(rows: Blobs) {
    super(growingRowsSchema, rows);
  }

  sqlUpdating(sqlRowsOfBlobsAfter: (revision: number) => Sql, filledRevision: number | undefined): Iterable<Sql> {
    if (filledRevision !== undefined)
      return [sql`INSERT OR IGNORE INTO ${this.name} ${sqlRowsOfBlobsAfter(filledRevision)}`];
    const indexName = sql`tables.${quoted(`${this.definition} links`)}`;
    return [
      sql`CREATE TABLE ${this.name} AS ${sqlRowsOfBlobsAfter(0)}`,
      sql`CREATE UNIQUE INDEX ${indexName} ON ${quoted(this.definition)} (${columnOf()})`,
    ];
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

/** why: not a table for each collection, as updating them all can take longer than working the rows out. */
export function tableOf(rows: Blobs): NodeTable | undefined {
  switch (rows.query.of) {
    case "rowsOfEachGroup":
      return new RebuiltTable(rows);
    case "membersOf":
    case "rowsUnion":
      return growingTableOf(rows);
    default:
      return undefined;
  }
}
