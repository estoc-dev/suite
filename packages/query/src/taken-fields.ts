import { encodeObject, type Field, type SchemaObject, setOf, typeNameOf, type ValueMap } from "@estoc/object";
import { type DataOf, link, schema, set, string } from "@estoc/schema";
import { Blobs, collectionAlike, membersTold, Rows } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";
import { kindOf, LinkedObjects, linkTo, linkToCollection, type VariantOf } from "./linked-objects.ts";
import { fieldOf, requireFieldIn, requireLinkAt } from "./row-fields.ts";

const takenFieldSchemas = {
  field: schema("Taken Field", { rowField: string(), name: string() }),
  fieldAt: schema("Taken Field At", { rowField: string(), link: string(), name: string() }),
  link: schema("Taken Link", { rowField: string() }),
};

export type TakenField = VariantOf<typeof takenFieldSchemas>;

function requireFieldsTaken(rows: Rows<ValueMap>, rowSchema: SchemaObject, taken: readonly TakenField[]): void {
  requireFieldIn(rowSchema);
  const told = (rowField: string) => `the field ${rowField} of ${rowSchema.title}`;
  const fieldTakenOf = (schemaRead: SchemaObject, rowField: string, field: string): Field => {
    const fieldRead = fieldOf(schemaRead, field);
    // why: a row leaves out what the row it is taken of left out, which a field that each row holds cannot.
    if (fieldRead.optional === true && fieldOf(rowSchema, rowField).optional !== true)
      throw new Error(`${told(rowField)} takes the field ${field}, which a row of ${schemaRead.title} may leave out`);
    return fieldRead;
  };
  const givenBy = (takenField: TakenField): Field => {
    switch (takenField.of) {
      case "field":
        return fieldTakenOf(rows.rowSchema, takenField.object.data.rowField, takenField.object.data.name);
      case "link":
        return { type: "link" };
      case "fieldAt": {
        const { rowField, link: linkField, name } = takenField.object.data;
        const schemaRead = rows.rowSchema;
        const rowsLinked = rows.expression.rowsLinkedAt(linkField);
        if (rowsLinked === undefined)
          throw new Error(
            `${told(rowField)} takes a field of what ${linkField} links to, and nothing tells which rows a row of ${schemaRead.title} links to there`,
          );
        if (!(rowsLinked instanceof Rows))
          throw new Error(
            `${told(rowField)} takes a field of what ${linkField} links to, which are ${membersTold(rowsLinked)} and hold no fields`,
          );
        const fieldRead = fieldTakenOf(rowsLinked.rowSchema, rowField, name);
        if (fieldOf(schemaRead, linkField).optional === true && fieldOf(rowSchema, rowField).optional !== true)
          throw new Error(
            `${told(rowField)} takes a field of what ${linkField} links to, which a row of ${schemaRead.title} may leave out`,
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

class RowsTaking<G extends ValueMap = ValueMap> extends DeclaredRows<DataOf<typeof rowsTakingKind>> {
  readonly of = "rowsTaking";
  readonly rows: Rows<ValueMap>;
  readonly taken: readonly TakenField[];
  readonly given: Rows<G>;

  constructor(rows: Rows<ValueMap>, rowSchema: SchemaObject<G>, taken: readonly TakenField[]) {
    const takenObjects = taken.map(({ object }) => object);
    const object = encodeObject(rowsTakingKind, {
      rows: linkToCollection(rows),
      rowSchema: linkTo(rowSchema),
      taken: setOf(takenObjects.map(linkTo)),
    });
    const linked = new LinkedObjects([rows], takenObjects, [rowSchema]);
    super(object, linked);
    this.rows = rows;
    this.taken = object.data.taken.map((takenField) => linked.variantAt(takenField, takenFieldSchemas));
    requireFieldsTaken(rows, rowSchema, this.taken);
    this.given = new Rows(this, rowSchema);
  }

  rowsLinkedAt(field: string): Blobs | undefined {
    const takenField = this.taken.find(({ object }) => object.data.rowField === field);
    if (takenField?.of === "link") return this.rows;
    return takenField?.of === "field" ? this.rows.expression.rowsLinkedAt(takenField.object.data.name) : undefined;
  }
}

export type { RowsTaking };

export type FieldTold =
  | { readonly take: "field"; readonly name: string }
  | { readonly take: "link" }
  | { readonly take: "fieldAt"; readonly link: string; readonly name: string };

export type TakenFieldTold = readonly [rowField: string, told: FieldTold];

function takenFieldOf([rowField, told]: TakenFieldTold): TakenField {
  switch (told.take) {
    case "field":
      return { of: "field", object: encodeObject(takenFieldSchemas.field, { rowField, name: told.name }) };
    case "link":
      return { of: "link", object: encodeObject(takenFieldSchemas.link, { rowField }) };
    case "fieldAt":
      return {
        of: "fieldAt",
        object: encodeObject(takenFieldSchemas.fieldAt, { rowField, link: told.link, name: told.name }),
      };
  }
}

export const rowsTaking = <G extends ValueMap>(
  rows: Rows<ValueMap>,
  rowSchema: SchemaObject<G>,
  taken: readonly TakenFieldTold[],
): RowsTaking<G> => new RowsTaking(rows, rowSchema, taken.map(takenFieldOf));

const linksAtKind = schema("Links At", { rows: link(), field: string() });

/**
 * - why: the members are of the class of the rows that the expression tells under the field and not of that
 *   the schema of the field tells, as a stranger writes an object that links anywhere under any field.
 * - why: the rows linked to are told without what they link to in turn, since what reads them holds their
 *   fields beside the link alone.
 */
class LinksAt extends DeclaredRows<DataOf<typeof linksAtKind>> {
  readonly of = "linksAt";
  readonly rows: Rows<ValueMap>;
  readonly given: Blobs;

  constructor(rows: Rows<ValueMap>, field: string) {
    super(encodeObject(linksAtKind, { rows: linkToCollection(rows), field }), new LinkedObjects([rows]));
    this.rows = rows;
    requireLinkAt(rows.rowSchema, field);
    const rowsLinked = rows.expression.rowsLinkedAt(field);
    this.given = rowsLinked === undefined ? new Blobs(this) : collectionAlike(rowsLinked, this);
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export type { LinksAt };

export const kindsOfTakenRows = {
  rowsTaking: kindOf(
    rowsTakingKind,
    ({ data }, linked) =>
      new RowsTaking(
        linked.rowsAt(data.rows),
        linked.schemaAt(data.rowSchema),
        data.taken.map((takenField) => linked.variantAt(takenField, takenFieldSchemas)),
      ),
    Object.values(takenFieldSchemas),
  ),
  linksAt: kindOf(linksAtKind, ({ data }, linked) => new LinksAt(linked.rowsAt(data.rows), data.field)),
};

export const linksAt = (rows: Rows<ValueMap>, field: string): LinksAt => new LinksAt(rows, field);

export function linkedRowsAt(rows: Rows<ValueMap>, field: string): LinksAt {
  if (rows.expression.rowsLinkedAt(field) === undefined)
    throw new Error(
      `nothing tells which rows a row of ${rows.rowSchema.title} links to under ${field}, and a row that a stranger wrote may link to any blob there`,
    );
  return linksAt(rows, field);
}
