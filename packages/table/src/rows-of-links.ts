import type { SchemaObject } from "@estoc/object";
import type { RowsExpression } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { sqlPlacedBlobs } from "./blob-rows.ts";
import { columnOf, columnsLinkedAt, fieldNamesOf } from "./columns.ts";
import { groupsReadBy, readsFieldsBesideLinks } from "./expression.ts";
import { tableOfFunction, tableOfSchema } from "./filled-tables.ts";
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

type RowsOfSchema = Extract<RowsExpression, { readonly of: "rowsOf" }>;

export function sqlRowsOfSchema(expression: RowsOfSchema, statement: Statement): Sql {
  const { links, rowSchema } = expression;
  if (readsFieldsBesideLinks(expression)) return sqlRowsBesideLinks(links, rowSchema, statement);
  const held = sql`SELECT * FROM ${statement.nameTable(tableOfSchema(rowSchema))} WHERE place <= ${statement.blobCount}`;
  if (links.of === "heldBlobs") return held;
  const columns = [sql`linked.*`, ...statement.keysOf(groupsReadBy(links), verbatim("linkRow"))];
  return sql`
    SELECT ${joined(columns, ", ")} FROM (${held}) linked
    JOIN (${sqlLinksHeldBy(links, statement)}) linkRow ON linkRow.${columnOf()} = linked.${columnOf()}`;
}

type RowsOfFunction = Extract<RowsExpression, { readonly of: "rowsOfFunction" }>;

export function sqlRowsOfFunction({ links, object, rowSchema }: RowsOfFunction, statement: Statement): Sql {
  const table = tableOfFunction(statement.functions.functionNamed(object.data.name, rowSchema));
  const given = sql`${statement.nameTable(table)} given`;
  const fields = [
    sql`given.${columnOf()}`,
    ...fieldNamesOf(rowSchema).map((fieldName) => sql`given.${columnOf(fieldName)}`),
  ];
  if (links.of === "heldBlobs")
    return sql`SELECT DISTINCT ${joined(fields, ", ")} FROM ${given} WHERE given.place <= ${statement.blobCount}`;
  const columns = [...fields, ...statement.keysOf(groupsReadBy(links), verbatim("linkRow"))];
  return sql`
    SELECT DISTINCT ${joined(columns, ", ")} FROM ${given}
    JOIN (${sqlLinksHeldBy(links, statement)}) linkRow ON linkRow.${columnOf()} = given.input
    WHERE given.place <= ${statement.blobCount}`;
}

function sqlObjectsPlacedAmong(links: RowsExpression, fields: readonly Sql[], statement: Statement): Sql {
  const placed = sql`(${sqlPlacedBlobs(statement)}) placed`;
  const isObject = sql`placed.${columnOf("schema")} IS NOT NULL`;
  if (links.of === "heldBlobs") return sql`SELECT ${joined(fields, ", ")} FROM ${placed} WHERE ${isObject}`;
  const columns = [...fields, ...statement.keysOf(groupsReadBy(links), verbatim("linkRow"))];
  return sql`
    SELECT DISTINCT ${joined(columns, ", ")} FROM ${placed}
    JOIN (${sqlLinksHeldBy(links, statement)}) linkRow ON linkRow.${columnOf()} = placed.${columnOf("blob")}
    WHERE ${isObject}`;
}

type ObjectsOf = Extract<RowsExpression, { readonly of: "objectsOf" }>;

export const sqlObjectsOf = ({ links }: ObjectsOf, statement: Statement): Sql =>
  sqlObjectsPlacedAmong(links, [sql`placed.${columnOf("blob")} AS ${columnOf()}`], statement);

type ObjectRows = Extract<RowsExpression, { readonly of: "objectRows" }>;

export const sqlObjectRows = ({ links }: ObjectRows, statement: Statement): Sql =>
  sqlObjectsPlacedAmong(
    links,
    [sql`placed.${columnOf("schema")}`, sql`placed.${columnOf("blob")} AS ${columnOf("object")}`],
    statement,
  );

type LinkRows = Extract<RowsExpression, { readonly of: "linkRows" }>;

export function sqlLinkRows({ links }: LinkRows, statement: Statement): Sql {
  const linking = verbatim("linking");
  const columns = [...columnsLinkedAt("link", links, linking), ...statement.keysOf(groupsReadBy(links), linking)];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(links)} linking`;
}
