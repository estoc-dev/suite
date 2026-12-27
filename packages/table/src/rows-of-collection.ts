import type { Link } from "@estoc/object";
import type { MembersOf, Query, QueryNode } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsLinkedAt, fieldNamesOfMembers } from "./columns.ts";
import { type MembersGivenTable, tableOfFunction, tableOfMembersGiven } from "./filled-tables.ts";
import { tellMembersGiven } from "./members-given.ts";
import type { Statement } from "./statement.ts";

function sqlLinksHeldBy(collection: Query, statement: Statement): Sql {
  const columns = [sql`linking.${columnOf()}`, ...statement.keysOf(collection.node.groupsRead, verbatim("linking"))];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(collection)} linking`;
}

function sqlRowsBesideLinks(collection: Query, statement: Statement): Sql {
  const columns = [
    sql`linking.${columnOf()}`,
    ...fieldNamesOfMembers(collection).map((fieldName) => sql`linking.${columnOf(fieldName)}`),
    ...statement.keysOf(collection.node.groupsRead, verbatim("linking")),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(collection)} linking`;
}

function sqlMembersGivenAmong(
  collection: Query,
  table: MembersGivenTable,
  membersGiven: Query,
  statement: Statement,
): Sql {
  const columns = [
    sql`given.${columnOf()}`,
    ...fieldNamesOfMembers(membersGiven).map((fieldName) => sql`given.${columnOf(fieldName)}`),
    ...statement.keysOf(collection.node.groupsRead, verbatim("linkRow")),
  ];
  return sql`
    SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameTableGivenOf(table, collection)} given
    JOIN (${sqlLinksHeldBy(collection, statement)}) linkRow ON linkRow.${columnOf()} = given.input`;
}

const namingTablesOf =
  ({ input }: Statement) =>
  (definition: Link<unknown>): Sql =>
    input.nameTableOfMembersGiven(definition);

export function sqlMembersOf(node: MembersOf, membersGiven: Query, statement: Statement): Sql {
  const { collection, memberFunction } = node;
  // why: these rows are told with their fields, so they are read of the statement and of no table.
  if (tellMembersGiven(node) === "sameRows") return sqlRowsBesideLinks(collection, statement);
  const table = tableOfMembersGiven(memberFunction, membersGiven, namingTablesOf(statement));
  return sqlMembersGivenAmong(collection, table, membersGiven, statement);
}

type RowsOfFunction = Extract<QueryNode, { readonly of: "rowsOfFunction" }>;

export function sqlRowsOfFunction(
  { collection, name, rowSchema }: RowsOfFunction,
  membersGiven: Query,
  statement: Statement,
): Sql {
  const table = tableOfFunction(statement.functions.functionNamed(name, rowSchema), namingTablesOf(statement));
  return sqlMembersGivenAmong(collection, table, membersGiven, statement);
}

type LinkRows = Extract<QueryNode, { readonly of: "linkRows" }>;

export function sqlLinkRows({ collection }: LinkRows, statement: Statement): Sql {
  const linking = verbatim("linking");
  const columns = [
    ...columnsLinkedAt("link", collection, linking),
    ...statement.keysOf(collection.node.groupsRead, linking),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(collection)} linking`;
}
