import { type DataObject, encodeObject, type Field, type SchemaObject, typeNameOf } from "@estoc/object";
import { link, schema, set, string } from "@estoc/schema";
import { Blobs, collectionLike, collectionOfType, Rows } from "./collection.ts";
import { rowsAt, schemaAt, type VariantOf, valuesAt, variantAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import { linkSetOf, linkTo } from "./links.ts";
import { blobType, type MemberType, RowType } from "./member-type.ts";
import { fieldOf, requireFieldIn, requireLinkAt } from "./row-fields.ts";

const takenFieldSchemas = {
  field: schema("Taken Field", { rowField: string(), name: string() }),
  fieldAt: schema("Taken Field At", { rowField: string(), link: string(), name: string() }),
  link: schema("Taken Link", { rowField: string() }),
};

export type TakenField = VariantOf<typeof takenFieldSchemas>;

function typeLinkedThrough(typeRead: MemberType, takenField: TakenField): MemberType | undefined {
  switch (takenField.of) {
    case "link":
      return typeRead;
    case "field":
      return typeRead.typeLinkedAt(takenField.object.data.name);
    case "fieldAt":
      return typeRead.typeLinkedAt(takenField.object.data.link)?.typeLinkedAt(takenField.object.data.name);
  }
}

function requireFieldsTaken(rows: Rows<SchemaObject>, rowSchema: SchemaObject, taken: readonly TakenField[]): void {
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
        const typeLinked = rows.query.memberType.typeLinkedAt(linkField);
        // why: a link alone, as a field of what an array or a set links to is one of each item, and a row holds one.
        if (!(typeLinked instanceof RowType) || fieldOf(schemaRead, linkField).type !== "link")
          throw new Error(
            `${told(rowField)} takes a field of what ${linkField} links to, and nothing tells which rows a row of ${schemaRead.title} links to there`,
          );
        const fieldRead = fieldTakenOf(typeLinked.rowSchema, rowField, name);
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

class RowsTaking<S extends SchemaObject = SchemaObject> extends CollectionDerivation<typeof RowsTaking.schema> {
  static readonly schema = schema("Rows Taking", { rows: link(), rowSchema: link(), taken: set(link()) });

  static async read(object: RowsTaking["object"]): Promise<Rows<SchemaObject>> {
    const { data } = object;
    const rowSchema = await schemaAt(data.rowSchema);
    const taken = await valuesAt(data.taken, (reference) => variantAt(reference, takenFieldSchemas));
    return new Rows(new RowsTaking(await rowsAt(data.rows), rowSchema, taken), rowSchema);
  }

  readonly of = "rowsTaking";
  readonly rows: Rows<S>;
  readonly rowSchema: SchemaObject;
  readonly taken: readonly TakenField[];
  readonly memberType: MemberType;
  readonly object: DataObject<typeof RowsTaking.schema>;

  constructor(rows: Rows<S>, rowSchema: SchemaObject, taken: readonly TakenField[]) {
    const { links, items: takenOnce } = linkSetOf(taken, ({ object }) => object);
    requireFieldsTaken(rows, rowSchema, takenOnce);
    super([rows]);
    this.rows = rows;
    this.rowSchema = rowSchema;
    this.taken = takenOnce;
    this.memberType = new RowType(
      rowSchema,
      takenOnce.flatMap((takenField) => {
        const typeLinked = typeLinkedThrough(rows.query.memberType, takenField);
        return typeLinked === undefined ? [] : [[takenField.object.data.rowField, typeLinked] as const];
      }),
    );
    this.object = encodeObject(RowsTaking.schema, {
      rows: linkTo(rows.query.object),
      rowSchema: linkTo(rowSchema),
      taken: links,
    });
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
 * why: `collectionLinkedAt` tells no collection for a field of the rows linked to, since a table that reads
 * them holds their fields beside the link, and none of what they link to in turn.
 */
class MembersLinkedAt<S extends SchemaObject = SchemaObject> extends CollectionDerivation<
  typeof MembersLinkedAt.schema
> {
  static readonly schema = schema("Members Linked At", { rows: link(), field: string() });

  static async read(object: MembersLinkedAt["object"]): Promise<Blobs> {
    const { data } = object;
    return membersLinkedAt(await rowsAt(data.rows), data.field);
  }

  readonly of = "membersLinkedAt";
  readonly rows: Rows<S>;
  readonly field: string;
  readonly memberType: MemberType;
  readonly object: DataObject<typeof MembersLinkedAt.schema>;

  constructor(rows: Rows<S>, field: string) {
    requireLinkAt(rows.rowSchema, field);
    super([rows]);
    this.rows = rows;
    this.field = field;
    this.memberType = rows.query.memberType.typeLinkedAt(field) ?? blobType;
    this.object = encodeObject(MembersLinkedAt.schema, { rows: linkTo(rows.query.object), field });
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export { MembersLinkedAt };

export const rowsTaking = <S extends SchemaObject, T extends SchemaObject>(
  rows: Rows<S>,
  rowSchema: T,
  taken: readonly TakenFieldTold[],
): Rows<T> => new Rows(new RowsTaking(rows, rowSchema, taken.map(takenFieldOf)), rowSchema);

/**
 * why: of the class of the collection whose fields a table holds beside the link, and blobs where it holds none,
 * as a table reads the members linked to as that class, whatever the type of the rows tells further on.
 */
export function membersLinkedAt<S extends SchemaObject>(rows: Rows<S>, field: string): Blobs {
  const query = new MembersLinkedAt(rows, field);
  const collectionLinked = rows.query.collectionLinkedAt(field);
  return collectionLinked === undefined ? new Blobs(query) : collectionLike(collectionLinked, query);
}

/**
 * why: of the type that the rows tell under the field and not of the schema of the field, as a stranger
 * writes an object that links anywhere under any field.
 */
export function linkedCollectionAt<S extends SchemaObject>(rows: Rows<S>, field: string): Blobs {
  if (rows.query.memberType.typeLinkedAt(field) === undefined)
    throw new Error(
      `nothing tells which rows a row of ${rows.rowSchema.title} links to under ${field}, and a row that a stranger wrote may link to any blob there`,
    );
  const query = new MembersLinkedAt(rows, field);
  return collectionOfType(query.memberType, query);
}
