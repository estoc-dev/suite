import type { ListDescription, PagedSnapshot } from "@estoc/app";
import { DataObject, type Field, type Link, memberOf, type Value } from "@estoc/object";

export const pageSize = 50;

export interface Column {
  readonly name: string;
  readonly field: Field;
}

export interface ListPage {
  readonly columns: readonly Column[];
  readonly rows: readonly (readonly (Value | undefined)[])[];
  readonly start: number;
  readonly rowCount: number;
  readonly snapshot: Link<unknown>;
  readonly previous?: number;
  readonly next?: number;
}

export async function readListPage(
  snapshot: Pick<PagedSnapshot, "name" | "page">,
  list: ListDescription,
  from: number | undefined,
): Promise<ListPage> {
  const page = await snapshot.page(list.name, from ?? 0, pageSize);
  const end = page.start + page.rows.length;
  const columns = Object.entries(list.rowSchema.fields).map(([name, field]): Column => ({ name, field }));
  const fieldsOrdered = list.order.map(({ field }) => field);
  // why: the fields a list is sorted by come first, so the order of its rows is read off the first columns.
  const shownColumns = [
    ...fieldsOrdered.flatMap((name) => columns.filter((column) => column.name === name)),
    ...columns.filter(({ name }) => !fieldsOrdered.includes(name)),
  ];
  const rows = page.rows.map((row) => {
    const { data } = new DataObject(row, list.rowSchema);
    return shownColumns.map(({ name }) => memberOf(data, name));
  });
  return {
    columns: shownColumns,
    rows,
    start: page.start,
    rowCount: page.rowCount,
    snapshot: snapshot.name,
    ...(page.start > 0 && { previous: Math.max(page.start - pageSize, 0) }),
    ...(end < page.rowCount && { next: end }),
  };
}
