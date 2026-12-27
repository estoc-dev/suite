import type { Link } from "@estoc/object";
import { committedRoots, type Grouping, isRowQuery, type Query } from "@estoc/query";
import type { SqliteStore } from "@estoc/store";
import { type Sql, sql } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { committedBlobsTable, linksOfObjectsTable, tableUnder } from "./filled-tables.ts";
import { isHeld } from "./followed-links.ts";
import { queryKeptByStore } from "./kept-by-store.ts";
import { sqlLinked } from "./object-functions.ts";
import type { Statement } from "./statement.ts";
import type { MembersKept, StatementInput } from "./statement-input.ts";

export interface RevisionRange {
  readonly after: number;
  readonly upTo: number;
}

/**
 * must: read revisions after a later one than 0 only to add to what was read up to that one. The input and each
 * query that the store keeps then give the members that they gained since, and not what the query is declared as of
 * the roots committed since.
 */
export class StoreRevisions implements StatementInput {
  readonly after: number;
  readonly upTo: number;
  readonly rowsMade = committedRoots;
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

  /** why: an input read as blobs or as objects is the same rows held as their links alone. */
  sqlMembersReadAs(query: Query): Sql {
    const rows = sqlLinked(this.rowsMade, this.#sqlCommittedRoots);
    return isRowQuery(query) ? rows : sql`SELECT ${columnOf()} FROM (${rows})`;
  }

  sqlLinksOfHeldIn(statement: Statement): Sql {
    return statement.nameTable(linksOfObjectsTable);
  }

  membersKeptOf(dependency: Query | Grouping): MembersKept | undefined {
    switch (queryKeptByStore(dependency)) {
      case "heldBlobs":
        return { areHeld: true, sqlMembersIn: () => this.#sqlHeldBlobsPut };
      case "committedBlobs":
        return { areHeld: false, sqlMembersIn: (statement) => this.#sqlCommittedBlobsIn(statement) };
      case undefined:
        return undefined;
    }
  }

  /** why: the tables are filled of each blob that the store holds, up to the last revision, before they are read. */
  hasFilledTablesOf(query: Query): boolean {
    return isHeld(query, this);
  }

  nameTableOfMembersGiven(definition: Link<unknown>): Sql {
    return tableUnder(definition);
  }

  get #sqlCommittedRoots(): Sql {
    return sql`
      SELECT link AS ${columnOf("root")}, revision AS ${columnOf("revision")}
      FROM (${this.#store.rootsAtRevision(this.upTo)}) WHERE revision > ${this.after}`;
  }

  get #sqlHeldBlobsPut(): Sql {
    return sql`SELECT link AS ${columnOf()} FROM (${this.#store.blobsAtRevision(this.upTo)}) WHERE revision > ${this.after}`;
  }

  #sqlCommittedBlobsIn(statement: Statement): Sql {
    const revision = columnOf("revision");
    return sql`
      SELECT * FROM ${statement.nameTable(committedBlobsTable)}
      WHERE ${revision} > ${this.after} AND ${revision} <= ${this.upTo}`;
  }
}
