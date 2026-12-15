import { encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Blobs } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { type Sql, sql } from "@estoc/store/sqlite";
import { tableUnder } from "./filled-tables.ts";

export interface NodeTable {
  readonly definition: Link<unknown>;
  sqlUpdating(sqlRows: Sql): Iterable<Sql>;
  /** must: give undefined where the table, filled to `filledRevision`, does not tell the rows at `revision`. */
  sqlRowsAt(revision: number, filledRevision: number): Sql | undefined;
}

const rebuiltRowsSchema = schema("Rebuilt Rows", { rows: link() });

export class RebuiltTable implements NodeTable {
  readonly definition: Link<unknown>;
  readonly #name: Sql;

  constructor({ query }: Blobs) {
    this.definition = encodeObject(rebuiltRowsSchema, { rows: new LinkValue(query.object.link) }).link;
    this.#name = tableUnder(this.definition);
  }

  sqlUpdating(sqlRows: Sql): Iterable<Sql> {
    return [sql`DROP TABLE IF EXISTS ${this.#name}`, sql`CREATE TABLE ${this.#name} AS ${sqlRows}`];
  }

  sqlRowsAt(revision: number, filledRevision: number): Sql | undefined {
    return revision === filledRevision ? sql`SELECT * FROM ${this.#name}` : undefined;
  }
}

/**
 * why: a table is rebuilt at the first read after a write, and with one for each collection that read takes longer
 * than with none.
 */
export function tableOf(rows: Blobs): NodeTable | undefined {
  return rows.query.of === "rowsOfEachGroup" ? new RebuiltTable(rows) : undefined;
}
