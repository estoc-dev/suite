import type { ListDescription } from "@estoc/app";
import type { ListPage } from "./list-page.ts";
import { fragmentOf, type ListPlace } from "./place.ts";
import { quantityOf } from "./text.ts";
import { valueView } from "./value-view.tsx";

function orderTold({ order }: ListDescription): string {
  const fields = order.map(({ field, isDescending }) => (isDescending ? `${field} (descending)` : field));
  return fields.length === 0 ? "Sorted by no field." : `Sorted by ${fields.join(", ")}.`;
}

export function ListView({ list, page }: { list: ListDescription; page: ListPage }) {
  const placeAt = (from: number | undefined): ListPlace | undefined =>
    from === undefined ? undefined : { list: list.name, from, revision: page.revision };
  const previous = placeAt(page.previous);
  const next = placeAt(page.next);
  return (
    <>
      <h1>{list.name}</h1>
      <p className="note">{orderTold(list)}</p>
      <section className="card">
        {page.rows.length > 0 ? (
          <table>
            <thead>
              <tr>
                {page.columns.map((column) => (
                  <th key={column.name} data-type={column.field.type}>
                    {column.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {page.rows.map((row, rowIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a row has no name, and the rows of a page are shown in its order and not moved.
                <tr key={rowIndex}>
                  {page.columns.map((column, index) => (
                    <td key={column.name} data-type={column.field.type}>
                      {valueView(row[index], column.field)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="note">The page has no rows.</p>
        )}
      </section>
      <nav className="turns">
        {previous !== undefined && (
          <a className="link" href={fragmentOf(previous)}>
            Previous
          </a>
        )}
        <span className="muted">
          {page.rows.length > 0 ? (
            <>
              Rows {page.start + 1} to {page.start + page.rows.length} of {page.rowCount.toLocaleString("en")}
            </>
          ) : (
            quantityOf(page.rowCount, "row", "rows")
          )}
        </span>
        {next !== undefined && (
          <a className="link" href={fragmentOf(next)}>
            Next
          </a>
        )}
      </nav>
    </>
  );
}
