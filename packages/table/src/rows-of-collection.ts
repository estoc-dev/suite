import type { Blobs, CollectionQuery, MembersOf } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsLinkedAt, fieldNamesOfMembers } from "./columns.ts";
import { type FilledTable, tableOfFunction, tableOfMembersGiven } from "./filled-tables.ts";
import { tellMembersGiven } from "./members-given.ts";
import type { Statement } from "./statement.ts";

function sqlLinksHeldBy(collection: Blobs, statement: Statement): Sql {
  const columns = [sql`linking.${columnOf()}`, ...statement.keysOf(collection.query.groupsRead, verbatim("linking"))];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(collection)} linking`;
}

function sqlRowsBesideLinks(collection: Blobs, statement: Statement): Sql {
  const columns = [
    sql`linking.${columnOf()}`,
    ...fieldNamesOfMembers(collection).map((fieldName) => sql`linking.${columnOf(fieldName)}`),
    ...statement.keysOf(collection.query.groupsRead, verbatim("linking")),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(collection)} linking`;
}

function sqlMembersGivenAmong(collection: Blobs, table: FilledTable, membersGiven: Blobs, statement: Statement): Sql {
  const columns = [
    sql`given.${columnOf()}`,
    ...fieldNamesOfMembers(membersGiven).map((fieldName) => sql`given.${columnOf(fieldName)}`),
    ...statement.keysOf(collection.query.groupsRead, verbatim("linkRow")),
  ];
  return sql`
    SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameTable(table)} given
    JOIN (${sqlLinksHeldBy(collection, statement)}) linkRow ON linkRow.${columnOf()} = given.input`;
}

export function sqlMembersOf(query: MembersOf, membersGiven: Blobs, statement: Statement): Sql {
  const { collection, memberFunction } = query;
  // why: the table of a function holds what it gives of blobs held, and these rows may be given of others.
  if (tellMembersGiven(query) === "sameRows") return sqlRowsBesideLinks(collection, statement);
  return sqlMembersGivenAmong(collection, tableOfMembersGiven(memberFunction, membersGiven), membersGiven, statement);
}

type RowsOfFunction = Extract<CollectionQuery, { readonly of: "rowsOfFunction" }>;

export function sqlRowsOfFunction(
  { collection, name, rowSchema }: RowsOfFunction,
  membersGiven: Blobs,
  statement: Statement,
): Sql {
  const table = tableOfFunction(statement.functions.functionNamed(name, rowSchema));
  return sqlMembersGivenAmong(collection, table, membersGiven, statement);
}

type LinkRows = Extract<CollectionQuery, { readonly of: "linkRows" }>;

export function sqlLinkRows({ collection }: LinkRows, statement: Statement): Sql {
  const linking = verbatim("linking");
  const columns = [
    ...columnsLinkedAt("link", collection, linking),
    ...statement.keysOf(collection.query.groupsRead, linking),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(collection)} linking`;
}
