import { type DataObject, encodeObject, type Field, type SchemaObject, typeNameOf } from "@estoc/object";
import { link, schema, set, string } from "@estoc/schema";
import { CollectionNode } from "./collection-node.ts";
import { linkSetOf } from "./links.ts";
import { type MemberType, membersOfTypeTold, RowType } from "./member-type.ts";
import { type Query, queryOfType, RowQuery } from "./queries.ts";
import { readLinkedRowQuery, readLinkedSchema, readLinkedVariant, type VariantOf } from "./read-query.ts";
import { fieldOf, holdsLinks, requireFieldIn, requireLinkAt } from "./row-fields.ts";

const takenFieldSchemas = {
  field: schema("Taken Field", { rowField: string(), name: string() }),
  fieldAt: schema("Taken Field At", { rowField: string(), link: string(), name: string() }),
  link: schema("Taken Link", { rowField: string() }),
};

export type TakenField = VariantOf<typeof takenFieldSchemas>;

function typeLinkedThrough(typeRead: MemberType, takenField: TakenField): MemberType {
  switch (takenField.of) {
    case "link":
      return typeRead;
    case "field":
      return typeRead.typeLinkedAt(takenField.object.data.name);
    case "fieldAt":
      return typeRead.typeLinkedAt(takenField.object.data.link).typeLinkedAt(takenField.object.data.name);
  }
}

function requireFieldsTaken(rows: RowQuery<SchemaObject>, rowSchema: SchemaObject, taken: readonly TakenField[]): void {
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
        const typeLinked = rows.node.memberType.typeLinkedAt(linkField);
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

class RowsTaking<S extends SchemaObject = SchemaObject> extends CollectionNode<typeof RowsTaking.schema> {
  static readonly schema = schema("Rows Taking", { rows: link(), rowSchema: link(), taken: set(link()) });

  static async read(object: RowsTaking["object"]): Promise<RowQuery<SchemaObject>> {
    const { data } = object;
    const rowSchema = await readLinkedSchema(object, data.rowSchema);
    const taken = await Array.fromAsync(data.taken, (link) => readLinkedVariant(object, link, takenFieldSchemas));
    return new RowQuery(new RowsTaking(await readLinkedRowQuery(object, data.rows), rowSchema, taken), rowSchema);
  }

  readonly of = "rowsTaking";
  readonly rows: RowQuery<S>;
  readonly rowSchema: SchemaObject;
  readonly taken: readonly TakenField[];
  readonly memberType: MemberType;
  readonly object: DataObject<typeof RowsTaking.schema>;

  constructor(rows: RowQuery<S>, rowSchema: SchemaObject, taken: readonly TakenField[]) {
    const { blobs, items: takenOnce } = linkSetOf(taken, ({ object }) => object);
    requireFieldsTaken(rows, rowSchema, takenOnce);
    super([rows]);
    this.rows = rows;
    this.rowSchema = rowSchema;
    this.taken = takenOnce;
    this.memberType = new RowType(
      rowSchema,
      takenOnce.flatMap((takenField) => {
        const { rowField } = takenField.object.data;
        return holdsLinks(fieldOf(rowSchema, rowField))
          ? [[rowField, typeLinkedThrough(rows.node.memberType, takenField)] as const]
          : [];
      }),
    );
    this.object = encodeObject(RowsTaking.schema, {
      rows: rows.node.object,
      rowSchema,
      taken: blobs,
    });
  }

  collectionLinkedAt(field: string): Query | undefined {
    const takenField = this.taken.find(({ object }) => object.data.rowField === field);
    if (takenField?.of === "link") return this.rows;
    return takenField?.of === "field" ? this.rows.node.collectionLinkedAt(takenField.object.data.name) : undefined;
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
 * why: `collectionLinkedAt` tells no query for a field of the rows linked to, since a table that reads
 * them holds their fields beside the link, and none of what they link to in turn.
 */
class MembersLinkedAt<S extends SchemaObject = SchemaObject> extends CollectionNode<typeof MembersLinkedAt.schema> {
  static readonly schema = schema("Members Linked At", { rows: link(), field: string() });

  static async read(object: MembersLinkedAt["object"]): Promise<Query> {
    const { data } = object;
    return membersLinkedAt(await readLinkedRowQuery(object, data.rows), data.field);
  }

  readonly of = "membersLinkedAt";
  readonly rows: RowQuery<S>;
  readonly field: string;
  readonly memberType: MemberType;
  readonly object: DataObject<typeof MembersLinkedAt.schema>;

  constructor(rows: RowQuery<S>, field: string) {
    requireLinkAt(rows.rowSchema, field);
    super([rows]);
    this.rows = rows;
    this.field = field;
    this.memberType = rows.node.memberType.typeLinkedAt(field);
    this.object = encodeObject(MembersLinkedAt.schema, { rows: rows.node.object, field });
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export { MembersLinkedAt };

export const rowsTaking = <S extends SchemaObject, T extends SchemaObject>(
  rows: RowQuery<S>,
  rowSchema: T,
  taken: readonly TakenFieldTold[],
): RowQuery<T> => new RowQuery(new RowsTaking(rows, rowSchema, taken.map(takenFieldOf)), rowSchema);

/**
 * why: of the class that the type of the rows tells under the field and not of what the schema says of it, as a
 * stranger writes an object that links anywhere under any field.
 */
export function membersLinkedAt<S extends SchemaObject>(rows: RowQuery<S>, field: string): Query {
  const node = new MembersLinkedAt(rows, field);
  return queryOfType(node.memberType, node);
}

export function linkedCollectionAt<S extends SchemaObject>(rows: RowQuery<S>, field: string, type: MemberType): Query {
  const query = membersLinkedAt(rows, field);
  if (!query.node.memberType.fits(type))
    throw new Error(
      `nothing tells that a row of ${rows.rowSchema.title} links to ${membersOfTypeTold(type)} under ${field}, and a row that a stranger wrote may link to any blob there`,
    );
  return query;
}
