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

export class TakenFields<R extends RowsGiven, G extends ValueMap> {
  readonly #rowsRead: R;
  readonly #rowSchema: Schema<G>;
  readonly #rowsLinkedAt: (field: string) => RowsGiven | undefined;
  // why: not a parameter of the constructor, where a list would be taken that nothing held to the rows read.
  #fields: readonly TakenField[] = [];

  /** must: `rowsLinkedAt` gives the rows that `rowsRead` link to under a field, or none where the expression does not tell. */
  constructor(rowsRead: R, rowSchema: Schema<G>, rowsLinkedAt: (field: string) => RowsGiven | undefined) {
    requireFieldIn(rowSchema);
    this.#rowsRead = rowsRead;
    this.#rowSchema = rowSchema;
    this.#rowsLinkedAt = rowsLinkedAt;
  }

  takingField(rowField: string, field: string): TakenFields<R, G> {
    return this.#taking(rowField, { take: "field", name: field }, this.#fieldTakenOf(this.#rowsRead, rowField, field));
  }

  takingFieldAt(rowField: string, link: string, field: string): TakenFields<R, G> {
    const rowsLinked = this.#rowsLinkedAt(link);
    if (rowsLinked === undefined)
      throw new Error(
        `${this.#told(rowField)} takes a field of what ${link} links to, and nothing tells which rows a row of ${this.#rowsRead.rowSchema.document.title} links to there`,
      );
    const fieldRead = this.#fieldTakenOf(rowsLinked, rowField, field);
    // why: a row that leaves the link out has no row to take the field of, so it leaves the field out.
    if (
      fieldOf(this.#rowsRead.rowSchema, link).optional === true &&
      fieldOf(this.#rowSchema, rowField).optional !== true
    )
      throw new Error(
        `${this.#told(rowField)} takes a field of what ${link} links to, which a row of ${this.#rowsRead.rowSchema.document.title} may leave out`,
      );
    return this.#taking(rowField, { take: "fieldAt", link, name: field }, fieldRead);
  }

  takingLink(rowField: string): TakenFields<R, G> {
    return this.#taking(rowField, { take: "link" }, { type: "link" });
  }

  rowsExpression(): RowsTaking<R, G> {
    const { title, fields } = this.#rowSchema.document;
    const untold = Object.keys(fields).filter((name) => !this.#isTold(name));
    if (untold.length > 0) throw new Error(`rows of ${title} are not told what they take for ${untold.join(", ")}`);
    return { of: "rowsTaking", rows: this.#rowsRead, rowSchema: this.#rowSchema, taken: this.#fields };
  }

  #told(rowField: string): string {
    return `the field ${rowField} of ${this.#rowSchema.document.title}`;
  }

  #fieldTakenOf({ rowSchema }: RowsGiven, rowField: string, field: string): Field {
    const fieldRead = fieldOf(rowSchema, field);
    // why: a row leaves out what the row it is taken of left out, which a field that each row holds cannot.
    if (fieldRead.optional === true && fieldOf(this.#rowSchema, rowField).optional !== true)
      throw new Error(
        `${this.#told(rowField)} takes the field ${field}, which a row of ${rowSchema.document.title} may leave out`,
      );
    return fieldRead;
  }

  #isTold(rowField: string): boolean {
    return this.#fields.some(([told]) => told === rowField);
  }

  #taking(rowField: string, taken: TakenValue, given: Field): TakenFields<R, G> {
    const [type, rowType] = [typeNameOf(given), typeNameOf(fieldOf(this.#rowSchema, rowField))];
    if (this.#isTold(rowField)) throw new Error(`${this.#told(rowField)} is told twice what it takes`);
    if (type !== rowType) throw new Error(`${this.#told(rowField)} holds ${rowType}, and is given ${type}`);
    const nextFields = new TakenFields(this.#rowsRead, this.#rowSchema, this.#rowsLinkedAt);
    nextFields.#fields = [...this.#fields, [rowField, taken]];
    return nextFields;
  }
}

export function linksAt<R extends RowsGiven>(rows: R, field: string): RowsTaking<R, LinkData> {
  requireLinkAt(rows.rowSchema, field);
  // why: not told through TakenFields, which asks the kind of the rows to tell what they link to, and the one
  // field taken here is of the rows themselves.
  return { of: "rowsTaking", rows, rowSchema: linkSchema, taken: [["link", { take: "field", name: field }]] };
}
