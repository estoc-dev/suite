import type { Link } from "@estoc/object";
import type { Query } from "@estoc/query";
import type { Sql } from "@estoc/store/sqlite";
import type { Statement } from "./statement.ts";

export interface StatementInput {
  /**
   * must: select the `link` of each blob held, and with an object each blob of its closure. Each member of the input
   * is among them.
   */
  readonly heldBlobs: Sql;
  /**
   * must: select, under the columns of the fields `object` and `at` of an Arrival, the link of each blob held that the
   * input tells an arrival of, once, and when it arrived.
   */
  readonly arrivals: Sql;
  sqlMembersReadAs(query: Query): Sql;
  /** must: name a relation that gives each link of each object held. It may give the links of others. */
  sqlLinksOfHeldIn(statement: Statement): Sql;
  /**
   * must: select the members kept only where they are those that the definition of the query gives of this input, or,
   * where this input only adds to one read before, where their union with the members read before is what the
   * definition gives of the two inputs together.
   */
  sqlMembersKeptOf(query: Query): Sql | undefined;
  /** must: tell whether the tables that a statement names are filled of each member of `query` before it is run. */
  hasFilledTablesOf(query: Query): boolean;
  nameTableOfMembersGiven(definition: Link<unknown>): Sql;
}
