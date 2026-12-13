import type { SchemaObject } from "@estoc/object";
import { type Members, type MembersOf, type RowsExpression, rowSchemaOf } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsLinkedAt, fieldNamesOf, fieldNamesOfMembers } from "./columns.ts";
import { groupsReadBy, readsFieldsBesideLinks } from "./expression.ts";
import { type FilledTable, tableOfFunction, tableOfMembersGiven } from "./filled-tables.ts";
import type { Statement } from "./statement.ts";

function sqlLinksHeldBy(links: RowsExpression, statement: Statement): Sql {
  const columns = [sql`linking.${columnOf()}`, ...statement.keysOf(groupsReadBy(links), verbatim("linking"))];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(links)} linking`;
}

function sqlRowsBesideLinks(links: RowsExpression, rowSchema: SchemaObject, statement: Statement): Sql {
  const columns = [
    sql`linking.${columnOf()}`,
    ...fieldNamesOf(rowSchema).map((fieldName) => sql`linking.${columnOf(fieldName)}`),
    ...statement.keysOf(groupsReadBy(links), verbatim("linking")),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(links)} linking`;
}

function sqlMembersGivenAmong(
  collection: RowsExpression,
  table: FilledTable,
  membersGiven: Members,
  statement: Statement,
): Sql {
  const given = sql`${statement.nameTable(table)} given`;
  const fields = [
    sql`given.${columnOf()}`,
    ...fieldNamesOfMembers(membersGiven).map((fieldName) => sql`given.${columnOf(fieldName)}`),
  ];
  const isHeld = sql`given.place <= ${statement.blobCount}`;
  if (collection.of === "heldBlobs") return sql`SELECT DISTINCT ${joined(fields, ", ")} FROM ${given} WHERE ${isHeld}`;
  const columns = [...fields, ...statement.keysOf(groupsReadBy(collection), verbatim("linkRow"))];
  return sql`
    SELECT DISTINCT ${joined(columns, ", ")} FROM ${given}
    JOIN (${sqlLinksHeldBy(collection, statement)}) linkRow ON linkRow.${columnOf()} = given.input
    WHERE ${isHeld}`;
}

export function sqlMembersOf(expression: MembersOf, statement: Statement): Sql {
  const { collection, memberFunction, members } = expression;
  if (readsFieldsBesideLinks(expression)) return sqlRowsBesideLinks(collection, rowSchemaOf(members), statement);
  return sqlMembersGivenAmong(collection, tableOfMembersGiven(memberFunction), members, statement);
}

type RowsOfFunction = Extract<RowsExpression, { readonly of: "rowsOfFunction" }>;

export function sqlRowsOfFunction({ links, object, rowSchema, members }: RowsOfFunction, statement: Statement): Sql {
  const table = tableOfFunction(statement.functions.functionNamed(object.data.name, rowSchema));
  return sqlMembersGivenAmong(links, table, members, statement);
}

type LinkRows = Extract<RowsExpression, { readonly of: "linkRows" }>;

export function sqlLinkRows({ links }: LinkRows, statement: Statement): Sql {
  const linking = verbatim("linking");
  const columns = [...columnsLinkedAt("link", links, linking), ...statement.keysOf(groupsReadBy(links), linking)];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(links)} linking`;
}
