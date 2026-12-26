import type { CollectionQuery } from "@estoc/query";
import { type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { fieldValueOf } from "./field-value.ts";
import { sqlValueComparedOf } from "./list-order.ts";
import type { Statement } from "./statement.ts";

type KeptRows = Extract<CollectionQuery, { readonly of: "rowsWhere" | "rowsWithin" | "rowsAtMost" | "rowsLacking" }>;

export function sqlRowsKept(query: KeptRows, statement: Statement): Sql {
  const rows = statement.nameRows(query.rows);
  switch (query.of) {
    case "rowsWithin": {
      const { field, start, end } = query;
      return sql`
        SELECT * FROM ${rows} compared
        WHERE compared.${columnOf(field)} >= ${start} AND compared.${columnOf(field)} < ${end}`;
    }
    case "rowsAtMost": {
      const valueCompared = (field: string): Sql =>
        sqlValueComparedOf(query.rows.rowSchema, field, verbatim("compared"));
      return sql`
        SELECT * FROM ${rows} compared
        WHERE ${valueCompared(query.field)} <= ${valueCompared(query.boundField)}`;
    }
    case "rowsLacking":
      return sql`SELECT * FROM ${rows} compared WHERE compared.${columnOf(query.field)} IS NULL`;
    case "rowsWhere": {
      const { field } = query;
      return sql`
        SELECT * FROM ${rows} compared
        WHERE compared.${columnOf(field)} = ${fieldValueOf(query.rows.rowSchema, field, query.comparedValue)}`;
    }
  }
}
