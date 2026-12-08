import type { Schema, Value, ValueMap } from "@estoc/object";
import { Table } from "./table.ts";

export type QueryPart = Table<ValueMap> | Query<ValueMap> | Value;

export class Query<F extends ValueMap> {
  readonly rowSchema: Schema<F>;
  readonly texts: readonly string[];
  readonly parts: readonly QueryPart[];

  constructor(rowSchema: Schema<F>, texts: readonly string[], parts: readonly QueryPart[]) {
    this.rowSchema = rowSchema;
    this.texts = texts;
    this.parts = parts;
  }
}

/**
 * - why: a table or a query put into the text is what declares that the query reads it, so none is
 *   listed beside the text.
 * - must: the text reads nothing but the parts put into it. A table that the text names by itself is
 *   not filled, and is read with the rows written after the snapshot.
 * - must: the text gives the same rows wherever its parts hold the same, so it asks nothing of the
 *   clock or of chance.
 */
export const rowsSelecting =
  <F extends ValueMap>(rowSchema: Schema<F>) =>
  (texts: TemplateStringsArray, ...parts: readonly QueryPart[]): Query<F> =>
    new Query(rowSchema, texts, parts);

export const tablesReadBy = (rows: Table<ValueMap> | Query<ValueMap>): Table<ValueMap>[] =>
  rows instanceof Table
    ? [rows]
    : rows.parts.flatMap((part) => (part instanceof Table || part instanceof Query ? tablesReadBy(part) : []));
