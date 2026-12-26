import { type Blob, DecodedObject, type Link, schemaRoot } from "@estoc/object";
import { type Blobs, type Grouping, isGrouping, isRows } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, holdsFields } from "./columns.ts";
import { dependenciesReadOf, rowsOfInputHeldAsLinks } from "./kept-by-store.ts";
import { sqlBlobsOf, sqlLinksHeldIn } from "./object-functions.ts";

const [linksReached, links] = [verbatim("linksReached"), verbatim("links")];

export function collectSchemas(collection: Blobs): Blob[] {
  const schemas = new Map<Link<unknown>, Blob>([[schemaRoot.link, schemaRoot]]);
  const visited = new Set<Link<unknown>>();
  const visit = (each: Blobs | Grouping) => {
    const { link } = each.query.object;
    if (visited.has(link)) return;
    visited.add(link);
    const rows = isGrouping(each) ? undefined : isRows(each) ? each : rowsOfInputHeldAsLinks(each);
    if (rows !== undefined) schemas.set(rows.rowSchema.link, rows.rowSchema);
    dependenciesReadOf(each).forEach(visit);
  };
  visit(collection);
  return [...schemas.values()];
}

/**
 * - must: `heldBlobs` selects the `link` of each blob that the snapshot of a revision holds, `rows` selects some or
 *   all of the members of `collection` at that revision, and each of `blobs` selects the link and the bytes of
 *   objects.
 * - must: `blobs` give the closure of each object that `rows` selects, save the blobs that `heldBlobs` selects, the
 *   schemas collected of `collection`, and the object itself where `rows` selects its fields, which `holdsFields`
 *   tells of `collection`. They may give others.
 * - must: `linksOfHeld` gives each link of each object that `heldBlobs` selects. It may give the links of others.
 */
export class ClosedCollection<C extends Blobs = Blobs> {
  readonly collection: C;
  readonly rows: Sql;
  readonly blobs: readonly Sql[];
  readonly #heldBlobs: Sql;
  readonly #schemas: readonly Blob[];

  constructor(collection: C, heldBlobs: Sql, rows: Sql, blobs: readonly Sql[]) {
    this.collection = collection;
    this.rows = rows;
    this.blobs = blobs;
    this.#heldBlobs = heldBlobs;
    this.#schemas = collectSchemas(collection);
  }

  get #blobsLinking(): readonly Sql[] {
    return holdsFields(this.collection)
      ? [sqlBlobsOf(this.collection.rowSchema, this.rows), ...this.blobs]
      : this.blobs;
  }

  /** why: a blob that the snapshot holds and a schema are not missing, as what reads the rows has their closures. */
  #sqlIsMissing(link: Sql): Sql {
    const schemaLinks = this.#schemas.map((schema) => sql`${schema.link}`);
    return sql`
      ${link} NOT IN (${joined(schemaLinks, ", ")})
      AND NOT EXISTS (SELECT 1 FROM (${this.#heldBlobs}) put WHERE put.link = ${link})`;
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

  #sqlAvailableLinks(linksOfHeld: Sql): Sql {
    const linksOfSchemas = this.#schemas.flatMap((schema) =>
      (schema instanceof DecodedObject ? schema.links : []).map((link) => sql`VALUES (${schema.link}, ${link})`),
    );
    const linksOfBlobs = this.#blobsLinking.map((blobs) => sqlLinksHeldIn(sql`(${blobs})`));
    return joined([sql`SELECT object, link FROM ${linksOfHeld}`, ...linksOfSchemas, ...linksOfBlobs], " UNION ");
  }

  sqlLinks(linksOfHeld: Sql): Sql {
    return sql`
      SELECT object, link FROM (${this.#sqlAvailableLinks(linksOfHeld)})
      WHERE object IN (SELECT ${columnOf()} FROM (${this.rows}))`;
  }

  // why: the links of each object hold its type, so a blob that holds no link in `links` is no object, and these
  // pair it with nothing, itself included.
  sqlClosures(linksOfHeld: Sql): Sql {
    return sql`
      WITH RECURSIVE ${links} (object, link) AS (${this.#sqlAvailableLinks(linksOfHeld)}),
      closure (object, link) AS (
        SELECT root.${columnOf()}, root.${columnOf()} FROM (${this.rows}) root
          WHERE EXISTS (SELECT 1 FROM ${links} held WHERE held.object = root.${columnOf()})
        UNION
        SELECT closure.object, held.link FROM closure JOIN ${links} held ON held.object = closure.link
      )
      SELECT object, link FROM closure`;
  }
}
