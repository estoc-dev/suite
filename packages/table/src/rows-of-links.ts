import type { SchemaObject } from "@estoc/object";
import type { LinkData, RowsExpression } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { sqlPlacedBlobs } from "./blob-rows.ts";
import { columnOf, fieldNamesOf } from "./columns.ts";
import { groupsReadBy, readsFieldsBesideLinks } from "./expression.ts";
import { tableOfFunction, tableOfSchema } from "./filled-tables.ts";
import type { Statement } from "./statement.ts";

function sqlLinksHeldBy(links: RowsExpression<LinkData>, statement: Statement): Sql {
  const columns = [
    sql`linking.${columnOf("link")} AS ${columnOf()}`,
    ...statement.keysOf(groupsReadBy(links), verbatim("linking")),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(links)} linking`;
}

function sqlRowsBesideLinks(links: RowsExpression<LinkData>, rowSchema: SchemaObject, statement: Statement): Sql {
  const columns = [
    sql`linking.${columnOf("link")} AS ${columnOf()}`,
    ...fieldNamesOf(rowSchema).map(
      (fieldName) => sql`linking.${columnOf("link", fieldName)} AS ${columnOf(fieldName)}`,
    ),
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

export function sqlRowsOfFunction({ links, name, rowSchema }: RowsOfFunction, statement: Statement): Sql {
  const table = tableOfFunction(statement.functions.functionNamed(name, rowSchema));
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

type RowsOfObjects = Extract<RowsExpression, { readonly of: "rowsOfObjects" }>;

export function sqlObjectsOf({ links }: RowsOfObjects, statement: Statement): Sql {
  const fields = [sql`placed.${columnOf("schema")}`, sql`placed.${columnOf("blob")} AS ${columnOf("object")}`];
  const placed = sql`(${sqlPlacedBlobs(statement)}) placed`;
  if (links.of === "heldBlobs")
    return sql`SELECT ${joined(fields, ", ")} FROM ${placed} WHERE placed.${columnOf("schema")} IS NOT NULL`;
  const columns = [...fields, ...statement.keysOf(groupsReadBy(links), verbatim("linkRow"))];
  return sql`
    SELECT DISTINCT ${joined(columns, ", ")} FROM ${placed}
    JOIN (${sqlLinksHeldBy(links, statement)}) linkRow ON linkRow.${columnOf()} = placed.${columnOf("blob")}
    WHERE placed.${columnOf("schema")} IS NOT NULL`;
}
