import { type EncodedObject, type Field, type LinkValue, type Schema, typeNameOf, type ValueMap } from "@estoc/object";
import {
  type ComparedValue,
  fieldOf,
  linksAt,
  type MembersExpression,
  type RowsExpression,
  rowsOfSchema,
  rowsWhere,
  type TakenField,
  type TakenValue,
} from "./expression.ts";

type FieldGiving<F extends ValueMap, T> = { [M in keyof F & string]: [F[M]] extends [T] ? M : never }[keyof F & string];

type FieldTaking<G extends ValueMap, T> = { [N in keyof G & string]: [T] extends [G[N]] ? N : never }[keyof G & string];

export class TakenFields<R extends Rows<ValueMap>, G extends ValueMap> {
  readonly rowsRead: R;
  readonly #rowSchema: Schema<G>;
  readonly #fields: readonly TakenField[];

  constructor(rowsRead: R, rowSchema: Schema<G>, fields: readonly TakenField[] = []) {
    this.rowsRead = rowsRead;
    this.#rowSchema = rowSchema;
    this.#fields = fields;
  }

  takingField(rowField: string, field: string): TakenFields<R, G> {
    const { rowSchema } = this.rowsRead;
    const fieldRead = fieldOf(rowSchema, field);
    // why: what a row takes of a field that the row it is taken of left out is not settled.
    if (fieldRead.optional === true)
      throw new Error(
        `${this.#told(rowField)} takes the field ${field}, which a row of ${rowSchema.document.title} may leave out`,
      );
    return this.#taking(rowField, { take: "field", name: field }, fieldRead);
  }

  takingLink(rowField: string): TakenFields<R, G> {
    return this.#taking(rowField, { take: "link" }, { type: "link" });
  }

  rows(): Rows<G> {
    const { title, fields } = this.#rowSchema.document;
    const untold = Object.keys(fields).filter((name) => !this.#isTold(name));
    if (untold.length > 0) throw new Error(`rows of ${title} are not told what they take for ${untold.join(", ")}`);
    if (this.#fields.length === 0) throw new Error(`rows of ${title} take no field, and so read nothing`);
    return new Rows({
      of: "rowsTaking",
      rows: this.rowsRead.expression,
      rowSchema: this.#rowSchema,
      taken: this.#fields,
    });
  }

  #told(rowField: string): string {
    return `the field ${rowField} of ${this.#rowSchema.document.title}`;
  }

  #isTold(rowField: string): boolean {
    return this.#fields.some(([told]) => told === rowField);
  }

  #taking(rowField: string, taken: TakenValue, given: Field): TakenFields<R, G> {
    const [type, rowType] = [typeNameOf(given), typeNameOf(fieldOf(this.#rowSchema, rowField))];
    if (this.#isTold(rowField)) throw new Error(`${this.#told(rowField)} is told twice what it takes`);
    if (type !== rowType) throw new Error(`${this.#told(rowField)} holds ${rowType}, and is given ${type}`);
    return new TakenFields(this.rowsRead, this.#rowSchema, [...this.#fields, [rowField, taken]]);
  }
}

/**
 * why: each field is told what it takes in a call of its own and not under a key of one object, since
 * the types check a name that is given alone against the fields of the schema, and let an object
 * have keys that the schema has not.
 */
export class PartialRows<F extends ValueMap, G extends ValueMap> {
  readonly #taken: TakenFields<Rows<F>, G>;

  constructor(taken: TakenFields<Rows<F>, G>) {
    this.#taken = taken;
  }

  field<N extends keyof G & string, M extends FieldGiving<F, G[N]>>(rowField: N, field: M): PartialRows<F, G> {
    return new PartialRows(this.#taken.takingField(rowField, field));
  }

  /**
   * why: the rows are made in a step of their own and not as the last field is told what it takes,
   * since the types may see fewer fields of a schema than it has, and so cannot say which is the last.
   */
  rows(): Rows<G> {
    return this.#taken.rows();
  }
}

export class PartialObjectRows<F extends ValueMap, G extends ValueMap> extends PartialRows<F, G> {
  readonly #taken: TakenFields<ObjectRows<F>, G>;

  constructor(taken: TakenFields<ObjectRows<F>, G>) {
    super(taken);
    this.#taken = taken;
  }

  override field<N extends keyof G & string, M extends FieldGiving<F, G[N]>>(
    rowField: N,
    field: M,
  ): PartialObjectRows<F, G> {
    return new PartialObjectRows(this.#taken.takingField(rowField, field));
  }

  link<N extends FieldTaking<G, LinkValue<EncodedObject<F>>>>(rowField: N): PartialObjectRows<F, G> {
    return new PartialObjectRows(this.#taken.takingLink(rowField));
  }
}

/** why: links are compared as addresses, so a link is compared with one that is said to link to anything. */
export type ValueComparedWith<T> = T extends LinkValue<unknown> ? LinkValue<unknown> : Extract<T, ComparedValue>;

export type LinkedRow<N extends string> = Readonly<Record<N, LinkValue<unknown>>>;

/** why: it is bound to no store, so a module declares the rows it reads with no queryable at hand. */
export class Rows<F extends ValueMap> {
  readonly expression: RowsExpression<F>;

  constructor(expression: RowsExpression<F>) {
    this.expression = expression;
  }

  get rowSchema(): Schema<F> {
    return this.expression.rowSchema;
  }

  rowsTaking<G extends ValueMap>(rowSchema: Schema<G>): PartialRows<F, G> {
    return new PartialRows(new TakenFields(this, rowSchema));
  }

  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): Rows<F> {
    return new Rows(rowsWhere(this.expression, field, value));
  }

  /**
   * must: take no object linked to for the store's own because the rows are, since a statement that
   * the store recorded may link to what a stranger sent. Where it has to be a statement of the
   * store, ask whether a Record links to it.
   */
  linksAt<N extends string>(this: Rows<LinkedRow<N>>, field: N): Links {
    return new Links(linksAt(this.expression, field));
  }
}

/** why: set apart from rows that are taken of others, since the store may hold no blob of such a row, so its link is not taken. */
export class ObjectRows<F extends ValueMap> extends Rows<F> {
  override rowsTaking<G extends ValueMap>(rowSchema: Schema<G>): PartialObjectRows<F, G> {
    return new PartialObjectRows(new TakenFields(this, rowSchema));
  }

  override rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): ObjectRows<F> {
    return new ObjectRows(rowsWhere(this.expression, field, value));
  }
}

export class Links {
  readonly #members: MembersExpression;

  constructor(members: MembersExpression) {
    this.#members = members;
  }

  rowsOf<F extends ValueMap>(rowSchema: Schema<F>): ObjectRows<F> {
    return new ObjectRows(rowsOfSchema(this.#members, rowSchema));
  }
}

/** must: a blob may be an attachment or what a stranger sent as well as an object of the store's own. */
export const heldBlobs: Links = new Links({ of: "blobs" });
