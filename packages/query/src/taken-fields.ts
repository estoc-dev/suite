import { type Field, type Schema, typeNameOf, type ValueMap } from "@estoc/object";
import { type LinkData, linkSchema } from "./blob-rows.ts";
import { fieldOf, requireFieldIn, requireLinkAt } from "./row-fields.ts";
import type { RowsGiven } from "./rows-given.ts";

export type TakenValue =
  | { readonly take: "field"; readonly name: string }
  | { readonly take: "link" }
  | { readonly take: "fieldAt"; readonly link: string; readonly name: string };

export type TakenField = readonly [rowField: string, taken: TakenValue];

export interface RowsTaking<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsTaking";
  readonly rows: R;
  readonly taken: readonly TakenField[];
}

/** must: `rowsLinkedAt` gives the rows that `rows` link to under a field, or none where the expression does not tell. */
export function rowsTaking<R extends RowsGiven, G extends ValueMap>(
  rows: R,
  rowSchema: Schema<G>,
  taken: readonly TakenField[],
  rowsLinkedAt: (field: string) => RowsGiven | undefined,
): RowsTaking<R, G> {
  requireFieldIn(rowSchema);
  const told = (rowField: string) => `the field ${rowField} of ${rowSchema.document.title}`;
  const fieldTakenOf = (rowsRead: RowsGiven, rowField: string, field: string): Field => {
    const fieldRead = fieldOf(rowsRead.rowSchema, field);
    // why: a row leaves out what the row it is taken of left out, which a field that each row holds cannot.
    if (fieldRead.optional === true && fieldOf(rowSchema, rowField).optional !== true)
      throw new Error(
        `${told(rowField)} takes the field ${field}, which a row of ${rowsRead.rowSchema.document.title} may leave out`,
      );
    return fieldRead;
  };
  const givenOf = (rowField: string, value: TakenValue): Field => {
    switch (value.take) {
      case "field":
        return fieldTakenOf(rows, rowField, value.name);
      case "link":
        return { type: "link" };
      case "fieldAt": {
        const rowsLinked = rowsLinkedAt(value.link);
        if (rowsLinked === undefined)
          throw new Error(
            `${told(rowField)} takes a field of what ${value.link} links to, and nothing tells which rows a row of ${rows.rowSchema.document.title} links to there`,
          );
        const fieldRead = fieldTakenOf(rowsLinked, rowField, value.name);
        // why: a row that leaves the link out has no row to take the field of, so it leaves the field out.
        if (fieldOf(rows.rowSchema, value.link).optional === true && fieldOf(rowSchema, rowField).optional !== true)
          throw new Error(
            `${told(rowField)} takes a field of what ${value.link} links to, which a row of ${rows.rowSchema.document.title} may leave out`,
          );
        return fieldRead;
      }
    }
  };
  for (const [index, [rowField, value]] of taken.entries()) {
    const given = givenOf(rowField, value);
    const [type, rowType] = [typeNameOf(given), typeNameOf(fieldOf(rowSchema, rowField))];
    if (taken.slice(0, index).some(([earlier]) => earlier === rowField))
      throw new Error(`${told(rowField)} is told twice what it takes`);
    if (type !== rowType) throw new Error(`${told(rowField)} holds ${rowType}, and is given ${type}`);
  }
  const { title, fields } = rowSchema.document;
  const untold = Object.keys(fields).filter((name) => !taken.some(([rowField]) => rowField === name));
  if (untold.length > 0) throw new Error(`rows of ${title} are not told what they take for ${untold.join(", ")}`);
  return { of: "rowsTaking", rows, rowSchema, taken };
}

export function linksAt<R extends RowsGiven>(rows: R, field: string): RowsTaking<R, LinkData> {
  requireLinkAt(rows.rowSchema, field);
  // why: not told through `rowsTaking`, which is handed what the rows link to for a field of what they
  // link to, and the one field taken here is of the rows themselves.
  return { of: "rowsTaking", rows, rowSchema: linkSchema, taken: [["link", { take: "field", name: field }]] };
}
