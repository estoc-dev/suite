import { type Field, type SchemaObject, typeNameOf, type ValueMap } from "@estoc/object";
import { type LinkData, linkSchema } from "./blob-rows.ts";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { fieldOf, requireFieldIn, requireLinkAt } from "./row-fields.ts";

export type TakenValue =
  | { readonly take: "field"; readonly name: string }
  | { readonly take: "link" }
  | { readonly take: "fieldAt"; readonly link: string; readonly name: string };

export type TakenField = readonly [rowField: string, taken: TakenValue];

class RowsTaking<F extends ValueMap = ValueMap> extends DeclaredRows<F> {
  readonly of = "rowsTaking";
  readonly rows: RowsExpression;
  readonly rowSchema: SchemaObject<F>;
  readonly taken: readonly TakenField[];

  constructor(rows: RowsExpression, rowSchema: SchemaObject<F>, taken: readonly TakenField[]) {
    super([rows]);
    this.rows = rows;
    this.rowSchema = rowSchema;
    this.taken = taken;
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    const takenValue = this.taken.find(([rowField]) => rowField === field)?.[1];
    if (takenValue?.take === "link") return this.rows;
    return takenValue?.take === "field" ? this.rows.rowsLinkedAt(takenValue.name) : undefined;
  }
}

export type { RowsTaking };

export function rowsTaking<G extends ValueMap>(
  rows: RowsExpression,
  rowSchema: SchemaObject<G>,
  taken: readonly TakenField[],
): RowsTaking<G> {
  requireFieldIn(rowSchema);
  const told = (rowField: string) => `the field ${rowField} of ${rowSchema.title}`;
  const fieldTakenOf = (rowsRead: RowsExpression, rowField: string, field: string): Field => {
    const fieldRead = fieldOf(rowsRead.rowSchema, field);
    // why: a row leaves out what the row it is taken of left out, which a field that each row holds cannot.
    if (fieldRead.optional === true && fieldOf(rowSchema, rowField).optional !== true)
      throw new Error(
        `${told(rowField)} takes the field ${field}, which a row of ${rowsRead.rowSchema.title} may leave out`,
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
        const rowsLinked = rows.rowsLinkedAt(value.link);
        if (rowsLinked === undefined)
          throw new Error(
            `${told(rowField)} takes a field of what ${value.link} links to, and nothing tells which rows a row of ${rows.rowSchema.title} links to there`,
          );
        const fieldRead = fieldTakenOf(rowsLinked, rowField, value.name);
        // why: a row that leaves the link out has no row to take the field of, so it leaves the field out.
        if (fieldOf(rows.rowSchema, value.link).optional === true && fieldOf(rowSchema, rowField).optional !== true)
          throw new Error(
            `${told(rowField)} takes a field of what ${value.link} links to, which a row of ${rows.rowSchema.title} may leave out`,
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
  const { title, fields } = rowSchema;
  const untold = Object.keys(fields).filter((name) => !taken.some(([rowField]) => rowField === name));
  if (untold.length > 0) throw new Error(`rows of ${title} are not told what they take for ${untold.join(", ")}`);
  return new RowsTaking(rows, rowSchema, taken);
}

export function linksAt(rows: RowsExpression, field: string): RowsTaking<LinkData> {
  requireLinkAt(rows.rowSchema, field);
  return rowsTaking(rows, linkSchema, [["link", { take: "field", name: field }]]);
}
