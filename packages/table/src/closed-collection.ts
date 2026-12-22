import { type Blob, type Link, schemaRoot } from "@estoc/object";
import { type Blobs, type Grouping, isGrouping, isRows } from "@estoc/query";
import { blobsAtRevision } from "@estoc/store";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { sqlBlobsOf, sqlLinksHeldIn } from "./object-functions.ts";

const linksReached = verbatim("linksReached");

export function collectSchemas(collection: Blobs): Blob[] {
  const schemas = new Map<Link<unknown>, Blob>([[schemaRoot.link, schemaRoot]]);
  const visited = new Set<Link<unknown>>();
  const visit = (each: Blobs | Grouping) => {
    const { object, dependencies } = each.query;
    if (visited.has(object.link)) return;
    visited.add(object.link);
    if (!isGrouping(each) && isRows(each)) schemas.set(each.rowSchema.link, each.rowSchema);
    dependencies.forEach(visit);
  };
  visit(collection);
  return [...schemas.values()];
}

/**
 * - must: `rows` selects some or all of the members of `collection` at `revision`, and each of `blobs` selects the link
 *   and the bytes of objects.
 * - must: `blobs` give each blob in the closure of a row beside the row, and each member that is told as a blob and
 *   not as a row, save those that the snapshot of `revision` holds and the schemas collected of `collection`. They may
 *   give others.
 */
export class ClosedCollection {
  readonly rows: Sql;
  readonly blobs: readonly Sql[];
  readonly #collection: Blobs;
  readonly #revision: number;
  readonly #schemas: readonly Blob[];

  constructor(collection: Blobs, revision: number, rows: Sql, blobs: readonly Sql[]) {
    this.rows = rows;
    this.blobs = blobs;
    this.#collection = collection;
    this.#revision = revision;
    this.#schemas = collectSchemas(collection);
  }

  get #blobsLinking(): readonly Sql[] {
    return isRows(this.#collection) ? [sqlBlobsOf(this.#collection.rowSchema, this.rows), ...this.blobs] : this.blobs;
  }

  /** why: a blob that the snapshot holds and a schema are not missing, as what reads the rows has their closures. */
  #sqlIsMissing(link: Sql): Sql {
    const schemaLinks = this.#schemas.map((schema) => sql`${schema.link}`);
    return sql`
      ${link} NOT IN (${joined(schemaLinks, ", ")})
      AND NOT EXISTS (SELECT 1 FROM (${blobsAtRevision(this.#revision)}) put WHERE put.link = ${link})`;
  }

  get sqlMissingBlobs(): Sql {
    const sqlLinksOfReached = this.#blobsLinking.map(
      (each) => sql`
        SELECT held.link FROM ${linksReached} reached
        JOIN (${sqlLinksHeldIn(sql`(${each})`)}) held ON held.object = reached.link
        WHERE ${this.#sqlIsMissing(verbatim("held.link"))}`,
    );
    const sqlBlobsReached = this.blobs.map(
      (each) => sql`SELECT link, bytes FROM (${each}) WHERE link IN (SELECT link FROM ${linksReached})`,
    );
    return sql`
      WITH RECURSIVE ${linksReached} (link) AS (
        ${joined([sql`SELECT ${columnOf()} FROM (${this.rows})`, ...sqlLinksOfReached], " UNION ")}
      )
      ${joined([sql`SELECT NULL AS link, NULL AS bytes WHERE false`, ...sqlBlobsReached], " UNION ")}`;
  }
}
