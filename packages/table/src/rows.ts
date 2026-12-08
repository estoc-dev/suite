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

declare const end: unique symbol;

export class ValuePath<T> {
  declare readonly [end]?: T;
  readonly taken: TakenValue;

  constructor(taken: TakenValue) {
    this.taken = taken;
  }
}

function fieldOf({ document }: Schema, name: string): Field {
  const field = Object.hasOwn(document.fields, name) ? document.fields[name] : undefined;
  if (field === undefined) throw new Error(`a row of ${document.title} has no field ${name}`);
  return field;
}

export class RowPath<F extends ValueMap> {
  readonly #rowSchema: Schema<F>;

  constructor(rowSchema: Schema<F>) {
    this.#rowSchema = rowSchema;
  }

  field<N extends keyof F & string>(name: N): ValuePath<F[N]> {
    fieldOf(this.#rowSchema, name);
    return new ValuePath({ take: "field", name });
  }
}

export class ObjectPath<F extends ValueMap> extends RowPath<F> {
  get link(): ValuePath<LinkValue<EncodedObject<F>>> {
    return new ValuePath({ take: "link" });
  }
}

type PathsOf<F extends ValueMap> = { readonly [N in keyof F]-?: ValuePath<F[N]> };

function expressionTaking(
  { rowSchema, expression }: ExpressedRows,
  takenSchema: Schema,
  paths: { readonly [rowField: string]: ValuePath<unknown> },
): RowsExpression {
  const { title, fields } = takenSchema.document;
  if (Object.keys(fields).length === 0) throw new Error("rows taken along no path read nothing");
  for (const name of Object.keys(paths))
    if (!Object.hasOwn(fields, name)) throw new Error(`a path is given for ${name}, which ${title} has not`);
  const taken = Object.entries(fields).map(([name, takenField]) => {
    const path = Object.hasOwn(paths, name) ? paths[name] : undefined;
    if (path === undefined) throw new Error(`no path is given for the field ${name} of ${title}`);
    const refuse = (reason: string): never => {
      throw new Error(`the path of ${name} in ${title} ${reason}`);
    };
    if (path.taken.take === "link" && !givesObjects(expression))
      refuse(`takes the link of a row of ${rowSchema.document.title}, and those rows are no objects of the store`);
    const field: Field = path.taken.take === "link" ? { type: "link" } : fieldOf(rowSchema, path.taken.name);
    // why: what a row takes of a field that the row it is taken of left out is not settled.
    if (path.taken.take === "field" && field.optional === true)
      refuse(`takes the field ${path.taken.name}, which a row of ${rowSchema.document.title} may leave out`);
    const [type, takenType] = [typeNameOf(field), typeNameOf(takenField)];
    if (type !== takenType) refuse(`gives ${type}, and the row takes ${takenType}`);
    return [name, path.taken] as const;
  });
  return { of: "rowsTaking", rows: expression, taken };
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

  rowsTaking<G extends ValueMap>(rowSchema: Schema<G>, paths: (row: RowPath<F>) => PathsOf<G>): Rows<G> {
    return new Rows(rowSchema, expressionTaking(this, rowSchema, paths(new RowPath(this.rowSchema))));
  }

  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): Rows<F> {
    return new Rows(this.rowSchema, expressionWhere(this, field, value));
  }

  /**
   * must: the objects linked to are the store's own only as far as the rows are, since what a row
   * that comes of a stranger's object links to is whatever the stranger named.
   */
  linksAt<N extends string>(this: Rows<LinkedRow<N>>, field: N): Links {
    fieldOf(this.rowSchema, field);
    return new Links(this.expression, field);
  }
}

/** why: set apart from rows that are taken of others, which are no blobs of the store and so have no link to take. */
export class ObjectRows<F extends ValueMap> extends Rows<F> {
  override rowsTaking<G extends ValueMap>(rowSchema: Schema<G>, paths: (row: ObjectPath<F>) => PathsOf<G>): Rows<G> {
    return new Rows(rowSchema, expressionTaking(this, rowSchema, paths(new ObjectPath(this.rowSchema))));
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
