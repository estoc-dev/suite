import type { QueryNode } from "@estoc/query";
import { type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { fieldValueOf } from "./field-value.ts";
import { sqlValueComparedOf } from "./list-order.ts";
import type { Statement } from "./statement.ts";

type KeptRows = Extract<QueryNode, { readonly of: "rowsWhere" | "rowsWithin" | "rowsAtMost" | "rowsLacking" }>;

export function sqlRowsKept(node: KeptRows, statement: Statement): Sql {
  const rows = statement.nameRows(node.rows);
  switch (node.of) {
    case "rowsWithin": {
      const { field, start, end } = node;
      return sql`
        SELECT * FROM ${rows} compared
        WHERE compared.${columnOf(field)} >= ${start} AND compared.${columnOf(field)} < ${end}`;
    }
    case "rowsAtMost": {
      const valueCompared = (field: string): Sql =>
        sqlValueComparedOf(node.rows.rowSchema, field, verbatim("compared"));
      return sql`
        SELECT * FROM ${rows} compared
        WHERE ${valueCompared(node.field)} <= ${valueCompared(node.boundField)}`;
    }
    case "rowsLacking":
      return sql`SELECT * FROM ${rows} compared WHERE compared.${columnOf(node.field)} IS NULL`;
    case "rowsWhere": {
      const { field } = node;
      return sql`
        SELECT * FROM ${rows} compared
        WHERE compared.${columnOf(field)} = ${fieldValueOf(node.rows.rowSchema, field, node.comparedValue)}`;
    }
  }
}
