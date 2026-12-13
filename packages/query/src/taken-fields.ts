import { encodeObject, type Field, type SchemaObject, setOf, type TypedObject, typeNameOf } from "@estoc/object";
import { type DataOf, link, schema, set, string } from "@estoc/schema";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { kindOf, LinkedObjects, linkTo, type VariantOf } from "./linked-objects.ts";
import { blobMembers, type Members, rowMembersOf, rowSchemaOf } from "./members.ts";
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
    const schemaRead = rowSchemaOf(rowsRead.members);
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
        const schemaRead = rowSchemaOf(rows.members);
        const rowsLinked = rows.rowsLinkedAt(linkField);
        if (rowsLinked === undefined)
          throw new Error(
            `${told(rowField)} takes a field of what ${linkField} links to, and nothing tells which rows a row of ${schemaRead.title} links to there`,
          );
        const fieldRead = fieldTakenOf(rowsLinked, rowField, name);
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

class RowsTaking extends DeclaredRows<DataOf<typeof rowsTakingKind>> {
  readonly of = "rowsTaking";
  readonly rows: RowsExpression;
  readonly rowSchema: SchemaObject;
  readonly members: Members;
  readonly taken: readonly TakenField[];

  constructor(object: TypedObject<DataOf<typeof rowsTakingKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.rows = linked.rowsAt(object.data.rows);
    this.rowSchema = linked.schemaAt(object.data.rowSchema);
    this.members = rowMembersOf(this.rowSchema);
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

export type FieldTold =
  | { readonly take: "field"; readonly name: string }
  | { readonly take: "link" }
  | { readonly take: "fieldAt"; readonly link: string; readonly name: string };

export type TakenFieldTold = readonly [rowField: string, told: FieldTold];

function takenFieldOf([rowField, told]: TakenFieldTold): TypedObject {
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

const membersLinkedAtKind = schema("Members Linked At", { rows: link(), field: string() });

/**
 * - why: the members are told by the rows that the expression tells under the field and not by the schema of
 *   the field, as a stranger writes an object that links anywhere under any field.
 * - why: the rows linked to are told without what they link to in turn, since what reads them holds their
 *   fields beside the link alone.
 */
class MembersLinkedAt extends DeclaredRows<DataOf<typeof membersLinkedAtKind>> {
  readonly of = "membersLinkedAt";
  readonly rows: RowsExpression;
  readonly members: Members;

  constructor(object: TypedObject<DataOf<typeof membersLinkedAtKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.rows = linked.rowsAt(object.data.rows);
    requireLinkAt(rowSchemaOf(this.rows.members), object.data.field);
    this.members = this.rows.rowsLinkedAt(object.data.field)?.members ?? blobMembers;
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export type { MembersLinkedAt };

export const kindsOfTakenRows = {
  rowsTaking: kindOf(rowsTakingKind, RowsTaking, Object.values(takenFieldSchemas)),
  membersLinkedAt: kindOf(membersLinkedAtKind, MembersLinkedAt),
};

export function membersLinkedAt(rows: RowsExpression, field: string): MembersLinkedAt {
  return new MembersLinkedAt(
    encodeObject(membersLinkedAtKind, { rows: linkTo(rows.object), field }),
    new LinkedObjects([rows]),
  );
}

export function linkedRowsAt(rows: RowsExpression, field: string): MembersLinkedAt {
  if (rows.rowsLinkedAt(field) === undefined)
    throw new Error(
      `nothing tells which rows a row of ${rowSchemaOf(rows.members).title} links to under ${field}, and a row that a stranger wrote may link to any blob there`,
    );
  return membersLinkedAt(rows, field);
}
