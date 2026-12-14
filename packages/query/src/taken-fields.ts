import {
  encodeObject,
  type Field,
  type Reader,
  type SchemaObject,
  setOf,
  type TypedObject,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, link, schema, set, string } from "@estoc/schema";
import { Blobs, collectionLike, Rows, requireRows } from "./collection.ts";
import { rowsAt, schemaAt, type VariantOf, valuesAt, variantAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import { inSetOrder, type LinkedValue, linkedValueOf, linkTo } from "./linked-values.ts";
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
  const fieldTakenOf = (rowsRead: Blobs, rowField: string, field: string): Field => {
    requireRows(rowsRead);
    const schemaRead = rowsRead.rowSchema;
    const fieldRead = fieldOf(schemaRead, field);
    // why: a row leaves out what the row it is taken of left out, which a field that each row holds cannot.
    if (fieldRead.optional === true && fieldOf(rowSchema, rowField).optional !== true)
      throw new Error(`${told(rowField)} takes the field ${field}, which a row of ${schemaRead.title} may leave out`);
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
        const schemaRead = rows.rowSchema;
        const collectionLinked = rows.query.collectionLinkedAt(linkField);
        if (collectionLinked === undefined)
          throw new Error(
            `${told(rowField)} takes a field of what ${linkField} links to, and nothing tells which rows a row of ${schemaRead.title} links to there`,
          );
        const fieldRead = fieldTakenOf(collectionLinked, rowField, name);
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

class RowsTaking<F extends ValueMap = ValueMap> extends CollectionDerivation<DataOf<typeof RowsTaking.schema>> {
  static readonly schema = schema("Rows Taking", { rows: link(), rowSchema: link(), taken: set(link()) });

  static async read({ data }: RowsTaking["object"], reader: Reader): Promise<Rows<ValueMap>> {
    const rowSchema = await schemaAt(reader, data.rowSchema.link);
    const taken = await valuesAt(reader, data.taken, (reader, link) => variantAt(reader, link, takenFieldSchemas));
    return new Rows(new RowsTaking(await rowsAt(reader, data.rows.link), rowSchema, taken), rowSchema);
  }

  readonly of = "rowsTaking";
  readonly rows: Rows<F>;
  readonly rowSchema: SchemaObject;
  readonly taken: readonly TakenField[];
  readonly object: TypedObject<DataOf<typeof RowsTaking.schema>>;

  constructor(rows: Rows<F>, rowSchema: SchemaObject, taken: readonly TakenField[]) {
    const takenOnce = inSetOrder(taken, ({ object }) => object.link);
    requireFieldsTaken(rows, rowSchema, takenOnce);
    super();
    this.rows = rows;
    this.rowSchema = rowSchema;
    this.taken = takenOnce;
    this.object = encodeObject(RowsTaking.schema, {
      rows: linkTo(rows.query.object),
      rowSchema: linkTo(rowSchema),
      taken: setOf(takenOnce.map((takenField) => linkTo(takenField.object))),
    });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.rows.query, this.rowSchema, ...this.taken.map(({ object }) => linkedValueOf(object))];
  }

  get dependencies(): readonly Blobs[] {
    return [this.rows];
  }

  collectionLinkedAt(field: string): Blobs | undefined {
    const takenField = this.taken.find(({ object }) => object.data.rowField === field);
    if (takenField?.of === "link") return this.rows;
    return takenField?.of === "field" ? this.rows.query.collectionLinkedAt(takenField.object.data.name) : undefined;
  }
}

export { RowsTaking };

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

/**
 * why: the rows linked to are told without what they link to in turn, since what reads them holds their
 * fields beside the link alone.
 */
class MembersLinkedAt<F extends ValueMap = ValueMap> extends CollectionDerivation<
  DataOf<typeof MembersLinkedAt.schema>
> {
  static readonly schema = schema("Members Linked At", { rows: link(), field: string() });

  static async read({ data }: MembersLinkedAt["object"], reader: Reader): Promise<Blobs> {
    return membersLinkedAt(await rowsAt(reader, data.rows.link), data.field);
  }

  readonly of = "membersLinkedAt";
  readonly rows: Rows<F>;
  readonly field: string;
  readonly object: TypedObject<DataOf<typeof MembersLinkedAt.schema>>;

  constructor(rows: Rows<F>, field: string) {
    requireLinkAt(rows.rowSchema, field);
    super();
    this.rows = rows;
    this.field = field;
    this.object = encodeObject(MembersLinkedAt.schema, { rows: linkTo(rows.query.object), field });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.rows.query];
  }

  get dependencies(): readonly Blobs[] {
    return [this.rows];
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export { MembersLinkedAt };

export const rowsTaking = <F extends ValueMap, G extends ValueMap>(
  rows: Rows<F>,
  rowSchema: SchemaObject<G>,
  taken: readonly TakenFieldTold[],
): Rows<G> => new Rows(new RowsTaking(rows, rowSchema, taken.map(takenFieldOf)), rowSchema);

/**
 * why: of the class of the rows that the query tells under the field and not of the schema of the field,
 * as a stranger writes an object that links anywhere under any field.
 */
export function membersLinkedAt<F extends ValueMap>(rows: Rows<F>, field: string): Blobs {
  const query = new MembersLinkedAt(rows, field);
  const collectionLinked = rows.query.collectionLinkedAt(field);
  return collectionLinked === undefined ? new Blobs(query) : collectionLike(collectionLinked, query);
}

export function linkedCollectionAt<F extends ValueMap>(rows: Rows<F>, field: string): Blobs {
  if (rows.query.collectionLinkedAt(field) === undefined)
    throw new Error(
      `nothing tells which rows a row of ${rows.rowSchema.title} links to under ${field}, and a row that a stranger wrote may link to any blob there`,
    );
  return membersLinkedAt(rows, field);
}
