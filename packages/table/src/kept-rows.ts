import { type RowsExpression, rowSchemaOf, valueHeldBy } from "@estoc/query";
import { type Sql, sql } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { fieldValueOf } from "./field-value.ts";
import type { Statement } from "./statement.ts";

type KeptRows = Extract<RowsExpression, { readonly of: "rowsWhere" | "rowsWithin" | "rowsAtMost" | "rowsLacking" }>;

export function sqlRowsKept(expression: KeptRows, statement: Statement): Sql {
  const rows = statement.nameRows(expression.rows.expression);
  switch (expression.of) {
    case "rowsWithin": {
      const { field, start, end } = expression.object.data;
      return sql`
        SELECT * FROM ${rows} compared
        WHERE compared.${columnOf(field)} >= ${start} AND compared.${columnOf(field)} < ${end}`;
    }
    case "rowsAtMost": {
      const { field, boundField } = expression.object.data;
      return sql`
        SELECT * FROM ${rows} compared
        WHERE compared.${columnOf(field)} <= compared.${columnOf(boundField)}`;
    }
    case "rowsLacking":
      return sql`SELECT * FROM ${rows} compared WHERE compared.${columnOf(expression.object.data.field)} IS NULL`;
    case "rowsWhere": {
      const { field } = expression.object.data;
      return sql`
        SELECT * FROM ${rows} compared
        WHERE compared.${columnOf(field)} = ${fieldValueOf(rowSchemaOf(expression.members), field, valueHeldBy(expression.value))}`;
    }
  }
}
