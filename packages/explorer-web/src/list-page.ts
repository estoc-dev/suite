import type { Client, ListData } from "@estoc/explorer";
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

/**
 * why: a list sorted by no field is shown last row first, so that where it adds rows at its end, as one
 * of what a store records does, the newest come first.
 */
export const isShownLastFirst = ({ order }: ListData) => order.length === 0;

function spanFrom(near: number, step: number): [start: number, limit: number] {
  const far = Math.max(near + step * pageSize, 0);
  return [Math.min(near, far), Math.abs(far - near)];
}

export async function readListPage(
  source: Source,
  list: ListData,
  { schema, columns }: RowSchema,
  from: number | undefined,
  blobCount?: number,
): Promise<ListPage> {
  const step = isShownLastFirst(list) ? -1 : 1;
  const inOrderShown = <T>(front: T, end: T): [T, T] => (step > 0 ? [front, end] : [end, front]);
  // why: where a list shown last row first begins is not known before it is read, and the runtime counts a
  // negative start from the end of the list.
  const page = await (from === undefined && step < 0
    ? source.page(list.name, -pageSize, pageSize, blobCount)
    : source.page(list.name, ...spanFrom(from ?? 0, step), blobCount));
  const [near, far] = inOrderShown(page.start, page.start + page.rows.length);
  const [first, last] = inOrderShown(0, page.rowCount);
  // why: the fields a list is sorted by come first, so the order of its rows is read off the first columns.
  const shownColumns = [
    ...list.order.flatMap((name) => columns.filter((column) => column.name === name)),
    ...columns.filter(({ name }) => !list.order.includes(name)),
  ];
  const rows = page.rows.map((bytes) => {
    const { data } = decodeObject(bytes, schema);
    return shownColumns.map(({ name }) => memberOf(data, name));
  });
  return {
    columns: shownColumns,
    rows: step > 0 ? rows : rows.reverse(),
    start: page.start,
    rowCount: page.rowCount,
    blobCount: page.blobCount,
    ...(near !== first && { previous: Math.min(Math.max(near - step * pageSize, 0), page.rowCount) }),
    ...(far !== last && { next: far }),
  };
}
