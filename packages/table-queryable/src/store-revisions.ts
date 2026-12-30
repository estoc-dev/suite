import type { Link } from "@estoc/object";
import { heldBlobs, type Query } from "@estoc/query";
import type { SqliteStore } from "@estoc/store";
import { type Sql, sql } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { linksOfObjectsTable, tableUnder } from "./filled-tables.ts";
import { isHeld } from "./followed-links.ts";
import type { Statement } from "./statement.ts";
import type { StatementInput } from "./statement-input.ts";

export interface RevisionRange {
  readonly after: number;
  readonly upTo: number;
}

/**
 * must: read revisions after a later one than 0 only to add to what was read up to that one. The input, its
 * arrivals and the query `heldBlobs` then give the members that they gained since, and not what the query is
 * declared as of the roots committed since.
 */
export class StoreRevisions implements StatementInput {
  readonly after: number;
  readonly upTo: number;
  readonly #store: SqliteStore;

  constructor(store: SqliteStore, { after, upTo }: RevisionRange) {
    this.after = after;
    this.upTo = upTo;
    this.#store = store;
  }

  /** why: not of the range alone, as a root committed within it may link to a blob put before it. */
  get heldBlobs(): Sql {
    return this.#store.blobsAtRevision(this.upTo);
  }

  get arrivals(): Sql {
    return sql`
      SELECT link AS ${columnOf("object")}, at AS ${columnOf("at")}
      FROM (${this.#store.arrivalsAtRevision(this.upTo)}) WHERE revision > ${this.after}`;
  }

  sqlMembersReadAs(): Sql {
    return this.#sqlLinksWithin(this.#store.rootsAtRevision(this.upTo));
  }

  sqlLinksOfHeldIn(statement: Statement): Sql {
    return statement.nameTable(linksOfObjectsTable);
  }

  /** why: read of the blobs that the store keeps, which are the closure of its roots, and of no closure walked. */
  sqlMembersKeptOf({ node }: Query): Sql | undefined {
    return node.object.link === heldBlobs.node.object.link
      ? this.#sqlLinksWithin(this.#store.blobsAtRevision(this.upTo))
      : undefined;
  }

  /** why: the tables are filled of each blob that the store holds, up to the last revision, before they are read. */
  hasFilledTablesOf(query: Query): boolean {
    return isHeld(query);
  }

  nameTableOfMembersGiven(definition: Link<unknown>): Sql {
    return tableUnder(definition);
  }

  #sqlLinksWithin(sqlLinksOfRevisions: Sql): Sql {
    return sql`SELECT link AS ${columnOf()} FROM (${sqlLinksOfRevisions}) WHERE revision > ${this.after}`;
  }
}
