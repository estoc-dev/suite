import type { SchemaObject } from "@estoc/object";
import type { Grouping, Query, RowQuery } from "@estoc/query";
import type { Sql } from "@estoc/store/sqlite";
import type { Statement } from "./statement.ts";

export interface MembersKept {
  /** must: tell whether each member is among the `heldBlobs` of the input. */
  readonly areHeld: boolean;
  sqlMembersIn(statement: Statement): Sql;
}

export interface StatementInput {
  /**
   * must: select the `link` of each blob held, and with an object each blob of its closure. A member of the input is
   * among them, or is a row of `rowsMade` that links to objects among them.
   */
  readonly heldBlobs: Sql;
  /** must: give the rows that the members of the input are, where `heldBlobs` may lack those. */
  readonly rowsMade: RowQuery<SchemaObject> | undefined;
  sqlMembersReadAs(query: Query): Sql;
  /** must: give what is kept of a query only where it is what the definition of the query gives of this input. */
  membersKeptOf(dependency: Query | Grouping): MembersKept | undefined;
  /** must: tell whether the tables that a statement names are filled of each member of `query` before it is run. */
  hasFilledTablesOf(query: Query): boolean;
}
