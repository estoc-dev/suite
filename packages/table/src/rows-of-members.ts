import type { ValueMap } from "@estoc/object";
import type { Blobs, MembersOf, Rows, RowsExpression } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsLinkedAt, fieldNamesIn, fieldNamesOf } from "./columns.ts";
import { rowsReadAsGivenBy } from "./expression.ts";
import { type FilledTable, tableOfFunction, tableOfMembersGiven } from "./filled-tables.ts";
import type { Statement } from "./statement.ts";

function sqlLinksHeldBy(collection: Blobs, statement: Statement): Sql {
  const columns = [
    sql`linking.${columnOf()}`,
    ...statement.keysOf(collection.expression.groupsRead, verbatim("linking")),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(collection)} linking`;
}

function sqlRowsBesideLinks(rows: Rows<ValueMap>, statement: Statement): Sql {
  const columns = [
    sql`linking.${columnOf()}`,
    ...fieldNamesOf(rows.rowSchema).map((fieldName) => sql`linking.${columnOf(fieldName)}`),
    ...statement.keysOf(rows.expression.groupsRead, verbatim("linking")),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(rows)} linking`;
}

function sqlMembersGivenAmong(collection: Blobs, table: FilledTable, given: Blobs, statement: Statement): Sql {
  const columns = [
    sql`given.${columnOf()}`,
    ...fieldNamesIn(given).map((fieldName) => sql`given.${columnOf(fieldName)}`),
    ...statement.keysOf(collection.expression.groupsRead, verbatim("linkRow")),
  ];
  return sql`
    SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameTable(table)} given
    JOIN (${sqlLinksHeldBy(collection, statement)}) linkRow ON linkRow.${columnOf()} = given.input`;
}

export function sqlMembersOf(expression: MembersOf, statement: Statement): Sql {
  const rowsRead = rowsReadAsGivenBy(expression);
  if (rowsRead !== undefined) return sqlRowsBesideLinks(rowsRead, statement);
  return sqlMembersGivenAmong(expression.collection, tableOfMembersGiven(expression), expression.given, statement);
}

type RowsOfFunction = Extract<RowsExpression, { readonly of: "rowsOfFunction" }>;

export function sqlRowsOfFunction({ collection, object, given }: RowsOfFunction, statement: Statement): Sql {
  const table = tableOfFunction(statement.functions.functionNamed(object.data.name, given.rowSchema));
  return sqlMembersGivenAmong(collection, table, given, statement);
}

type LinkRows = Extract<RowsExpression, { readonly of: "linkRows" }>;

export function sqlLinkRows({ collection }: LinkRows, statement: Statement): Sql {
  const linking = verbatim("linking");
  const columns = [
    ...columnsLinkedAt("link", collection, linking),
    ...statement.keysOf(collection.expression.groupsRead, linking),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(collection)} linking`;
}
