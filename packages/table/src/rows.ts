import {
  type EncodedObject,
  encodeValue,
  type Field,
  type LinkValue,
  type Schema,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";
import {
  type ExpressedRows,
  givesObjects,
  type RowsExpression,
  type TakenValue,
  tableExpressionOf,
} from "./expression.ts";

function fieldOf({ document }: Schema, name: string): Field {
  const field = Object.hasOwn(document.fields, name) ? document.fields[name] : undefined;
  if (field === undefined) throw new Error(`a row of ${document.title} has no field ${name}`);
  return field;
}

type FieldGiving<F extends ValueMap, T> = { [M in keyof F & string]: [F[M]] extends [T] ? M : never }[keyof F & string];

type FieldTaking<G extends ValueMap, T> = [T] extends [never]
  ? never
  : { [N in keyof G & string]: [T] extends [G[N]] ? N : never }[keyof G & string];

type TakenField = readonly [rowField: string, taken: TakenValue];

type RowsLacking<F extends ValueMap, G extends ValueMap, L, Lacked extends keyof G & string> = [Lacked] extends [never]
  ? Rows<G>
  : PartialRows<F, G, L, Lacked>;

/**
 * why: each field is told what it takes in a call of its own and not under a key of one object, since
 * the types check a name that is given alone against the fields yet told nothing, and let an object
 * have keys that the schema has not.
 */
export class PartialRows<F extends ValueMap, G extends ValueMap, L, Lacked extends keyof G & string> {
  readonly #read: ExpressedRows;
  readonly #rowSchema: Schema<G>;
  readonly #taken: readonly TakenField[];

  constructor(read: ExpressedRows, rowSchema: Schema<G>, taken: readonly TakenField[]) {
    this.#read = read;
    this.#rowSchema = rowSchema;
    this.#taken = taken;
  }

  field<N extends Lacked, M extends FieldGiving<F, G[N]>>(
    rowField: N,
    field: M,
  ): RowsLacking<F, G, L, Exclude<Lacked, N>> {
    const { rowSchema } = this.#read;
    const fieldRead = fieldOf(rowSchema, field);
    // why: what a row takes of a field that the row it is taken of left out is not settled.
    if (fieldRead.optional === true)
      throw new Error(
        `${this.#told(rowField)} takes the field ${field}, which a row of ${rowSchema.document.title} may leave out`,
      );
    return this.#taking(rowField, { take: "field", name: field }, fieldRead);
  }

  link<N extends Lacked & FieldTaking<G, L>>(rowField: N): RowsLacking<F, G, L, Exclude<Lacked, N>> {
    const { rowSchema, expression } = this.#read;
    if (!givesObjects(expression))
      throw new Error(
        `${this.#told(rowField)} takes the link of a row of ${rowSchema.document.title}, and those rows are no objects of the store`,
      );
    return this.#taking(rowField, { take: "link" }, { type: "link" });
  }

  #told(rowField: string): string {
    return `the field ${rowField} of ${this.#rowSchema.document.title}`;
  }

  #taking<N extends Lacked>(rowField: N, taken: TakenValue, given: Field): RowsLacking<F, G, L, Exclude<Lacked, N>> {
    const [type, rowType] = [typeNameOf(given), typeNameOf(fieldOf(this.#rowSchema, rowField))];
    if (this.#taken.some(([told]) => told === rowField))
      throw new Error(`${this.#told(rowField)} is told twice what it takes`);
    if (type !== rowType) throw new Error(`${this.#told(rowField)} holds ${rowType}, and is given ${type}`);
    const allTaken = [...this.#taken, [rowField, taken] as const];
    const isLacking = allTaken.length < Object.keys(this.#rowSchema.document.fields).length;
    const rows = isLacking
      ? new PartialRows(this.#read, this.#rowSchema, allTaken)
      : new Rows(this.#rowSchema, { of: "rowsTaking", rows: this.#read.expression, taken: allTaken });
    return rows as RowsLacking<F, G, L, Exclude<Lacked, N>>;
  }
}

function partialRowsOf<F extends ValueMap, G extends ValueMap, L>(
  read: Rows<F>,
  rowSchema: Schema<G>,
): PartialRows<F, G, L, keyof G & string> {
  if (Object.keys(rowSchema.document.fields).length === 0)
    throw new Error(`rows of ${rowSchema.document.title} take no field, and so read nothing`);
  return new PartialRows(read, rowSchema, []);
}

type ComparedValue = LinkValue<unknown> | string | number | boolean;

/** why: links are compared as addresses, so a link is compared with one that is said to link to anything. */
type ValueComparedWith<T> = T extends LinkValue<unknown> ? LinkValue<unknown> : Extract<T, ComparedValue>;

function expressionWhere({ rowSchema, expression }: ExpressedRows, field: string, value: ComparedValue) {
  fieldOf(rowSchema, field);
  // why: a value is compared as a field holds it, so the two are equal in a statement.
  return { of: "rowsWhere", rows: expression, field, value: encodeValue(value) } as const;
}

type LinkedRow<N extends string> = Readonly<Record<N, LinkValue<unknown>>>;

// why: SQLite takes two names of columns for one where they differ in the case of ASCII letters alone.
const columnNameOf = (fieldName: string): string => fieldName.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

function requireColumnOfEachField({ document }: Schema): void {
  const fieldNames = new Map<string, string>();
  for (const fieldName of Object.keys(document.fields)) {
    const other = fieldNames.get(columnNameOf(fieldName));
    if (other !== undefined)
      throw new Error(`${document.title} has the fields ${other} and ${fieldName}, which are one column of a table`);
    fieldNames.set(columnNameOf(fieldName), fieldName);
  }
}

export class Rows<F extends ValueMap> {
  readonly rowSchema: Schema<F>;
  readonly expression: RowsExpression;

  constructor(rowSchema: Schema<F>, expression: RowsExpression) {
    requireColumnOfEachField(rowSchema);
    this.rowSchema = rowSchema;
    this.expression = expression;
  }

  rowsTaking<G extends ValueMap>(rowSchema: Schema<G>): PartialRows<F, G, never, keyof G & string> {
    return partialRowsOf(this, rowSchema);
  }

  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): Rows<F> {
    return new Rows(this.rowSchema, expressionWhere(this, field, value));
  }

  /**
   * must: take no object linked to for the store's own because the rows are, since a statement that
   * the store recorded may link to what a stranger sent. Where it has to be a statement of the
   * store, ask whether a Record links to it.
   */
  linksAt<N extends string>(this: Rows<LinkedRow<N>>, field: N): Links {
    fieldOf(this.rowSchema, field);
    return new Links(this.expression, field);
  }
}

/** why: set apart from rows that are taken of others, which are no blobs of the store and so have no link to take. */
export class ObjectRows<F extends ValueMap> extends Rows<F> {
  override rowsTaking<G extends ValueMap>(
    rowSchema: Schema<G>,
  ): PartialRows<F, G, LinkValue<EncodedObject<F>>, keyof G & string> {
    return partialRowsOf(this, rowSchema);
  }

  override rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): ObjectRows<F> {
    return new ObjectRows(this.rowSchema, expressionWhere(this, field, value));
  }
}

export class Links {
  readonly #linking: RowsExpression;
  readonly #field: string;

  constructor(linking: RowsExpression, field: string) {
    this.#linking = linking;
    this.#field = field;
  }

  rowsOf<F extends ValueMap>(rowSchema: Schema<F>): ObjectRows<F> {
    const table = tableExpressionOf(rowSchema);
    return new ObjectRows(rowSchema, { of: "rowsLinked", table, linking: this.#linking, field: this.#field });
  }
}
