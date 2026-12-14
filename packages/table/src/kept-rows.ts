import { type RowsExpression, valueHeldBy } from "@estoc/query";
import { type Sql, sql } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { fieldValueOf } from "./field-value.ts";
import type { Statement } from "./statement.ts";

type KeptRows = Extract<RowsExpression, { readonly of: "rowsWhere" | "rowsWithin" | "rowsAtMost" | "rowsLacking" }>;

export function sqlRowsKept(formula: KeptRows, statement: Statement): Sql {
  const rows = statement.nameRows(formula.rows);
  switch (formula.of) {
    case "rowsWithin": {
      const { field, start, end } = formula;
      return sql`
        SELECT * FROM ${rows} compared
        WHERE compared.${columnOf(field)} >= ${start} AND compared.${columnOf(field)} < ${end}`;
    }
    case "rowsAtMost": {
      const { field, boundField } = formula;
      return sql`
        SELECT * FROM ${rows} compared
        WHERE compared.${columnOf(field)} <= compared.${columnOf(boundField)}`;
    }
    case "rowsLacking":
      return sql`SELECT * FROM ${rows} compared WHERE compared.${columnOf(formula.field)} IS NULL`;
    case "rowsWhere": {
      const { field } = formula;
      return sql`
        SELECT * FROM ${rows} compared
        WHERE compared.${columnOf(field)} = ${fieldValueOf(formula.rows.rowSchema, field, valueHeldBy(formula.value))}`;
    }
  }
}
