import { type EncodedObject, encodeObject, type Field, type SchemaObject, setOf, typeNameOf } from "@estoc/object";
import { type DataOf, link, schema, set, string } from "@estoc/schema";
import { linkSchema } from "./blob-rows.ts";
import { DeclaredRows, kindOfRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { LinkedObjects, linkTo, type VariantOf } from "./linked-objects.ts";
import { fieldOf, requireFieldIn, requireLinkAt } from "./row-fields.ts";

const takenFieldSchemas = {
  field: schema("Taken Field", { rowField: string(), name: string() }),
  fieldAt: schema("Taken Field At", { rowField: string(), link: string(), name: string() }),
  link: schema("Taken Link", { rowField: string() }),
};

export type TakenField = VariantOf<typeof takenFieldSchemas>;

function requireFieldsTaken(rows: RowsExpression, rowSchema: SchemaObject, taken: readonly TakenField[]): void {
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
  const givenBy = (takenField: TakenField): Field => {
    switch (takenField.of) {
      case "field":
        return fieldTakenOf(rows, takenField.object.data.rowField, takenField.object.data.name);
      case "link":
        return { type: "link" };
      case "fieldAt": {
        const { rowField, link: linkField, name } = takenField.object.data;
        const rowsLinked = rows.rowsLinkedAt(linkField);
        if (rowsLinked === undefined)
          throw new Error(
            `${told(rowField)} takes a field of what ${linkField} links to, and nothing tells which rows a row of ${rows.rowSchema.title} links to there`,
          );
        const fieldRead = fieldTakenOf(rowsLinked, rowField, name);
        if (fieldOf(rows.rowSchema, linkField).optional === true && fieldOf(rowSchema, rowField).optional !== true)
          throw new Error(
            `${told(rowField)} takes a field of what ${linkField} links to, which a row of ${rows.rowSchema.title} may leave out`,
          );
        return fieldRead;
      }
    }
  };
  const rowFields = taken.map(({ object }) => object.data.rowField);
  for (const [index, takenField] of taken.entries()) {
    const rowField = takenField.object.data.rowField;
    const [type, rowType] = [typeNameOf(givenBy(takenField)), typeNameOf(fieldOf(rowSchema, rowField))];
    if (rowFields.indexOf(rowField) !== index) throw new Error(`${told(rowField)} is told twice what it takes`);
    if (type !== rowType) throw new Error(`${told(rowField)} holds ${rowType}, and is given ${type}`);
  }
  const { title, fields } = rowSchema;
  const untold = Object.keys(fields).filter((name) => !rowFields.includes(name));
  if (untold.length > 0) throw new Error(`rows of ${title} are not told what they take for ${untold.join(", ")}`);
}

const rowsTakingKind = schema("Rows Taking", { rows: link(), rowSchema: link(), taken: set(link()) });

class RowsTaking extends DeclaredRows<DataOf<typeof rowsTakingKind>> {
  readonly of = "rowsTaking";
  readonly rows: RowsExpression;
  readonly rowSchema: SchemaObject;
  readonly taken: readonly TakenField[];

  constructor(object: EncodedObject<DataOf<typeof rowsTakingKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.rows = linked.rowsAt(object.data.rows);
    this.rowSchema = linked.schemaAt(object.data.rowSchema);
    this.taken = object.data.taken.map((takenField) => linked.variantAt(takenField, takenFieldSchemas));
    requireFieldsTaken(this.rows, this.rowSchema, this.taken);
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    const takenField = this.taken.find(({ object }) => object.data.rowField === field);
    if (takenField?.of === "link") return this.rows;
    return takenField?.of === "field" ? this.rows.rowsLinkedAt(takenField.object.data.name) : undefined;
  }
}

export type { RowsTaking };

export const kindsOfTakenRows = {
  rowsTaking: kindOfRows(rowsTakingKind, RowsTaking, Object.values(takenFieldSchemas)),
};

export type FieldTold =
  | { readonly take: "field"; readonly name: string }
  | { readonly take: "link" }
  | { readonly take: "fieldAt"; readonly link: string; readonly name: string };

export type TakenFieldTold = readonly [rowField: string, told: FieldTold];

function takenFieldOf([rowField, told]: TakenFieldTold): EncodedObject {
  switch (told.take) {
    case "field":
      return encodeObject(takenFieldSchemas.field, { rowField, name: told.name });
    case "link":
      return encodeObject(takenFieldSchemas.link, { rowField });
    case "fieldAt":
      return encodeObject(takenFieldSchemas.fieldAt, { rowField, link: told.link, name: told.name });
  }
}

export function rowsTaking(
  rows: RowsExpression,
  rowSchema: SchemaObject,
  taken: readonly TakenFieldTold[],
): RowsTaking {
  const takenFields = taken.map(takenFieldOf);
  return new RowsTaking(
    encodeObject(rowsTakingKind, {
      rows: linkTo(rows.object),
      rowSchema: linkTo(rowSchema),
      taken: setOf(takenFields.map(linkTo)),
    }),
    new LinkedObjects([rows], takenFields, [rowSchema]),
  );
}

export function linksAt(rows: RowsExpression, field: string): RowsTaking {
  requireLinkAt(rows.rowSchema, field);
  return rowsTaking(rows, linkSchema, [["link", { take: "field", name: field }]]);
}
