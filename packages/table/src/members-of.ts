import type { SchemaObject } from "@estoc/object";
import { type LinkRows, type MemberFunction, type MembersOf, type RowsExpression, rowSchemaOf } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { sqlPlacedBlobs } from "./blob-rows.ts";
import { columnOf, columnsLinkedAt, fieldNamesOf } from "./columns.ts";
import { groupsReadBy, readsFieldsBesideLinks } from "./expression.ts";
import { tableOfFunction, tableOfSchema } from "./filled-tables.ts";
import { sqlLinked } from "./row-link.ts";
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

interface MembersGivenOfBlobs {
  readonly rows: Sql;
  readonly blob: Sql;
  readonly columns: readonly Sql[];
  readonly isGiven: Sql;
}

const fieldsGivenOf = (rowSchema: SchemaObject): Sql[] => [
  sql`given.${columnOf()}`,
  ...fieldNamesOf(rowSchema).map((fieldName) => sql`given.${columnOf(fieldName)}`),
];

function membersGivenOfBlobs(memberFunction: MemberFunction, statement: Statement): MembersGivenOfBlobs {
  const objectsPlaced = (columns: readonly Sql[]): MembersGivenOfBlobs => ({
    rows: sql`(${sqlPlacedBlobs(statement)}) given`,
    blob: sql`given.${columnOf("blob")}`,
    columns,
    isGiven: sql`given.${columnOf("schema")} IS NOT NULL`,
  });
  const isHeld = sql`given.place <= ${statement.blobCount}`;
  switch (memberFunction.of) {
    case "objectOfBlob":
      return objectsPlaced([sql`given.${columnOf("blob")} AS ${columnOf()}`]);
    case "heldObjectOfObject":
      return objectsPlaced([sql`given.${columnOf("schema")}`, sql`given.${columnOf("blob")} AS ${columnOf("object")}`]);
    case "rowOfSchema": {
      const { rowSchema } = memberFunction;
      const rows = sql`${statement.nameTable(tableOfSchema(rowSchema))} given`;
      return { rows, blob: sql`given.${columnOf()}`, columns: fieldsGivenOf(rowSchema), isGiven: isHeld };
    }
    case "rowsOfNamedFunction": {
      const { object, rowSchema } = memberFunction;
      const table = tableOfFunction(statement.functions.functionNamed(object.data.name, rowSchema));
      const rows = sql`${statement.nameTable(table)} given`;
      return { rows, blob: sql`given.input`, columns: fieldsGivenOf(rowSchema), isGiven: isHeld };
    }
  }
}

function sqlMembersGivenOfBlobs({ collection, memberFunction }: MembersOf, statement: Statement): Sql {
  const { rows, blob, columns, isGiven } = membersGivenOfBlobs(memberFunction, statement);
  if (collection.of === "heldBlobs") return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${rows} WHERE ${isGiven}`;
  const columnsWithKeys = [...columns, ...statement.keysOf(groupsReadBy(collection), verbatim("linkRow"))];
  return sql`
    SELECT DISTINCT ${joined(columnsWithKeys, ", ")} FROM ${rows}
    JOIN (${sqlLinksHeldBy(collection, statement)}) linkRow ON linkRow.${columnOf()} = ${blob}
    WHERE ${isGiven}`;
}

export function sqlMembersOf(expression: MembersOf, statement: Statement): Sql {
  if (readsFieldsBesideLinks(expression))
    return sqlRowsBesideLinks(expression.collection, rowSchemaOf(expression.members), statement);
  const given = sqlMembersGivenOfBlobs(expression, statement);
  return expression.memberFunction.of === "heldObjectOfObject" ? sqlLinked(expression, given) : given;
}

export function sqlLinkRows({ links }: LinkRows, statement: Statement): Sql {
  const linking = verbatim("linking");
  const columns = [...columnsLinkedAt("link", links, linking), ...statement.keysOf(groupsReadBy(links), linking)];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(links)} linking`;
}
