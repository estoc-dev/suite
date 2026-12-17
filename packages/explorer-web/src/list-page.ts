import type { Client, ListDescription } from "@estoc/app";
import {
  DataObject,
  type Field,
  type Link,
  memberOf,
  type SchemaObject,
  TaggedObject,
  type Value,
} from "@estoc/object";
import { readSchemaObject } from "./schema.ts";

export type Source = Pick<Client, "get" | "lists" | "page">;

export const pageSize = 50;

export interface Column {
  readonly name: string;
  readonly field: Field;
}

export interface RowSchema {
  readonly schema: SchemaObject;
  readonly columns: readonly Column[];
}

export async function readRowSchema(source: Source, link: Link<SchemaObject>): Promise<RowSchema> {
  const schema = await readSchemaObject(source, link);
  return { schema, columns: Object.entries(schema.fields).map(([name, field]) => ({ name, field })) };
}

export interface ListPage {
  readonly columns: readonly Column[];
  readonly rows: readonly (readonly (Value | undefined)[])[];
  readonly start: number;
  readonly rowCount: number;
  readonly revision: number;
  readonly previous?: number;
  readonly next?: number;
}

export async function readListPage(
  source: Source,
  list: ListDescription,
  { schema, columns }: RowSchema,
  from: number | undefined,
  revision?: number,
): Promise<ListPage> {
  const page = await source.page(list.name, from ?? 0, pageSize, revision);
  const end = page.start + page.rows.length;
  const fieldsOrdered = list.order.map(({ field }) => field);
  // why: the fields a list is sorted by come first, so the order of its rows is read off the first columns.
  const shownColumns = [
    ...fieldsOrdered.flatMap((name) => columns.filter((column) => column.name === name)),
    ...columns.filter(({ name }) => !fieldsOrdered.includes(name)),
  ];
  const rows = page.rows.map((row) => {
    const { data } = new DataObject(new TaggedObject(row), schema);
    return shownColumns.map(({ name }) => memberOf(data, name));
  });
  return {
    columns: shownColumns,
    rows,
    start: page.start,
    rowCount: page.rowCount,
    revision: page.revision,
    ...(page.start > 0 && { previous: Math.max(page.start - pageSize, 0) }),
    ...(end < page.rowCount && { next: end }),
  };
}
