import type { SchemaObject } from "@estoc/object";
import { type Members, type MembersOf, type RowsExpression, rowSchemaOf } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsLinkedAt, fieldNamesOf, fieldNamesOfMembers } from "./columns.ts";
import { readsFieldsBesideLinks } from "./expression.ts";
import { type FilledTable, tableOfFunction, tableOfMembersGiven } from "./filled-tables.ts";
import type { Statement } from "./statement.ts";

function sqlLinksHeldBy(collection: RowsExpression, statement: Statement): Sql {
  const columns = [sql`linking.${columnOf()}`, ...statement.keysOf(collection.groupsRead, verbatim("linking"))];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(collection)} linking`;
}

function sqlRowsBesideLinks(collection: RowsExpression, rowSchema: SchemaObject, statement: Statement): Sql {
  const columns = [
    sql`linking.${columnOf()}`,
    ...fieldNamesOf(rowSchema).map((fieldName) => sql`linking.${columnOf(fieldName)}`),
    ...statement.keysOf(collection.groupsRead, verbatim("linking")),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(collection)} linking`;
}

function sqlMembersGivenAmong(
  collection: RowsExpression,
  table: FilledTable,
  membersGiven: Members,
  statement: Statement,
): Sql {
  const columns = [
    sql`given.${columnOf()}`,
    ...fieldNamesOfMembers(membersGiven).map((fieldName) => sql`given.${columnOf(fieldName)}`),
    ...statement.keysOf(collection.groupsRead, verbatim("linkRow")),
  ];
  return sql`
    SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameTable(table)} given
    JOIN (${sqlLinksHeldBy(collection, statement)}) linkRow ON linkRow.${columnOf()} = given.input`;
}

export function sqlMembersOf(expression: MembersOf, statement: Statement): Sql {
  const {
    collection: { expression: collection },
    memberFunction,
    members,
  } = expression;
  if (readsFieldsBesideLinks(expression)) return sqlRowsBesideLinks(collection, rowSchemaOf(members), statement);
  return sqlMembersGivenAmong(collection, tableOfMembersGiven(memberFunction), members, statement);
}

type RowsOfFunction = Extract<RowsExpression, { readonly of: "rowsOfFunction" }>;

export function sqlRowsOfFunction(
  { collection: { expression: collection }, object, rowSchema, members }: RowsOfFunction,
  statement: Statement,
): Sql {
  const table = tableOfFunction(statement.functions.functionNamed(object.data.name, rowSchema));
  return sqlMembersGivenAmong(collection, table, members, statement);
}

type LinkRows = Extract<RowsExpression, { readonly of: "linkRows" }>;

export function sqlLinkRows({ collection: { expression: collection } }: LinkRows, statement: Statement): Sql {
  const linking = verbatim("linking");
  const columns = [
    ...columnsLinkedAt("link", collection, linking),
    ...statement.keysOf(collection.groupsRead, linking),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(collection)} linking`;
}
