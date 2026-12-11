import { type Client, type ListData, type OrderingFieldData, orderingFieldSchema } from "@estoc/app";
import { decodeObject, type Field, type Link, memberOf, type Schema, type Value } from "@estoc/object";
import { readSchema } from "./schema.ts";

export type Source = Pick<Client, "get" | "lists" | "page">;

export const pageSize = 50;

export interface Column {
  readonly name: string;
  readonly field: Field;
}

export interface RowSchema {
  readonly schema: Schema;
  readonly columns: readonly Column[];
}

export async function readRowSchema(source: Source, link: Link<Schema>): Promise<RowSchema> {
  const schema = await readSchema(source, link);
  return { schema, columns: Object.entries(schema.document.fields).map(([name, field]) => ({ name, field })) };
}

export interface ListPage {
  readonly columns: readonly Column[];
  readonly rows: readonly (readonly (Value | undefined)[])[];
  readonly start: number;
  readonly rowCount: number;
  readonly blobCount: number;
  readonly previous?: number;
  readonly next?: number;
}

export const orderOf = ({ order }: ListData): OrderingFieldData[] =>
  order.map((bytes) => decodeObject(bytes, orderingFieldSchema).data);

export async function readListPage(
  source: Source,
  list: ListData,
  { schema, columns }: RowSchema,
  from: number | undefined,
  blobCount?: number,
): Promise<ListPage> {
  const page = await source.page(list.name, from ?? 0, pageSize, blobCount);
  const end = page.start + page.rows.length;
  const fieldsOrdered = orderOf(list).map(({ field }) => field);
  // why: the fields a list is sorted by come first, so the order of its rows is read off the first columns.
  const shownColumns = [
    ...fieldsOrdered.flatMap((name) => columns.filter((column) => column.name === name)),
    ...columns.filter(({ name }) => !fieldsOrdered.includes(name)),
  ];
  const rows = page.rows.map((bytes) => {
    const { data } = decodeObject(bytes, schema);
    return shownColumns.map(({ name }) => memberOf(data, name));
  });
  return {
    columns: shownColumns,
    rows,
    start: page.start,
    rowCount: page.rowCount,
    blobCount: page.blobCount,
    ...(page.start > 0 && { previous: Math.max(page.start - pageSize, 0) }),
    ...(end < page.rowCount && { next: end }),
  };
}
