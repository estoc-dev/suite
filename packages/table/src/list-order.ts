import { itemsOf, type SchemaObject } from "@estoc/object";
import { fieldOf } from "@estoc/query";
import { type Sql, type SqliteConnection, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { bytesOrderedAsList } from "./field-value.ts";

const orderOfList = "order_of_list";

export function defineListOrderOn(connection: SqliteConnection): void {
  connection.defineFunctionNamed(orderOfList, ([list]) =>
    list === null || list === undefined ? null : bytesOrderedAsList(list),
  );
}

/**
 * why: a list is kept as the text of its JSON, which SQLite would compare letter by letter, so what a statement
 * compares in its place is bytes that go in the order of its items.
 */
export function sqlValueComparedOf(rowSchema: SchemaObject, fieldName: string, row: Sql): Sql {
  const column = sql`${row}.${columnOf(fieldName)}`;
  return itemsOf(fieldOf(rowSchema, fieldName)) === undefined ? column : sql`${verbatim(orderOfList)}(${column})`;
}
