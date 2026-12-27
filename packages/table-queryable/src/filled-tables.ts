import {
  type Blob,
  Closure,
  DataObject,
  DecodedObject,
  encodeObject,
  type Link,
  memberOf,
  Reference,
  type SchemaObject,
  TaggedObject,
} from "@estoc/object";
import {
  committedBlobOf,
  committedBlobSchema,
  committedBlobs,
  type MemberFunction,
  type NamedFunction,
  type Query,
} from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { joined, quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, fieldNamesOf, rowSchemaOf } from "./columns.ts";
import { fieldValueOf } from "./field-value.ts";

export interface PutBlob {
  readonly blob: Blob;
  readonly revision: number;
}

export interface FilledTable {
  readonly definition: Link<unknown>;
  readonly name: Sql;
  readonly sqlMaking: Sql;
  sqlKeepingRowsOf(blob: PutBlob): Promise<Sql[]>;
}

/**
 * why: what is given of a member is kept by the link of the member, so the table takes what is given of a member
 * that the store does not hold as it does that of a blob held.
 */
export interface MembersGivenTable extends FilledTable {
  sqlKeepingMembersGivenOf(member: Blob): Promise<Sql[]>;
}

export const tableUnder = (definition: Link<unknown>): Sql => sql`tables.${quoted(definition)}`;

/**
 * why: the column of a field is given no type, so that a number, a string and bytes are each kept as what they
 * are, and SQLite puts them in the order of their kind.
 */
export const columnsOf = (rowSchema: SchemaObject | undefined): Sql =>
  joined(
    (rowSchema === undefined ? [] : fieldNamesOf(rowSchema)).map((fieldName) => sql`, ${columnOf(fieldName)}`),
    "",
  );

export function valuesOf(rowSchema: SchemaObject | undefined, member: Blob): Sql {
  if (rowSchema === undefined) return joined([], "");
  if (!(member instanceof DataObject)) throw new Error(`a row of ${rowSchema.title} is kept as read by its schema`);
  return joined(
    fieldNamesOf(rowSchema).map((fieldName) => {
      const value = memberOf(member.data, fieldName);
      return sql`, ${value === undefined ? null : fieldValueOf(rowSchema, fieldName, value)}`;
    }),
    "",
  );
}

const committedBlobsDefinition = committedBlobs.node.object.link;

const committedBlobsName = tableUnder(committedBlobsDefinition);

export const committedBlobsTable: FilledTable = {
  definition: committedBlobsDefinition,
  name: committedBlobsName,
  sqlMaking: sql`
    CREATE TABLE IF NOT EXISTS ${committedBlobsName} (
      ${columnOf()} TEXT PRIMARY KEY
      ${columnsOf(committedBlobSchema)}
    ) WITHOUT ROWID`,
  async sqlKeepingRowsOf({ blob, revision }) {
    const row = await committedBlobOf(blob, revision);
    return [
      sql`
        INSERT OR IGNORE INTO ${committedBlobsName} (${columnOf()} ${columnsOf(committedBlobSchema)})
        VALUES (${row.link} ${valuesOf(committedBlobSchema, row)})`,
    ];
  },
};

type MembersGivenOfBlob = (blob: Blob) => Promise<readonly TaggedObject[]>;

type NamingTable = (definition: Link<unknown>) => Sql;

function tableOfMembersGivenOfEachBlob(
  definition: Link<unknown>,
  nameTable: NamingTable,
  rowSchema: SchemaObject | undefined,
  membersGivenOf: MembersGivenOfBlob,
): MembersGivenTable {
  const name = nameTable(definition);
  const sqlKeepingMembersGivenOf = async (member: Blob): Promise<Sql[]> =>
    (await membersGivenOf(member)).map(
      (given) => sql`
        INSERT OR IGNORE INTO ${name} (input, ${columnOf()} ${columnsOf(rowSchema)})
        VALUES (${member.link}, ${given.link} ${valuesOf(rowSchema, given)})`,
    );
  return {
    definition,
    name,
    // why: a member is kept under the blob it is given of beside its own link, since what reads the members
    // given of some blobs alone tells them by the blob, and a member may be given of more than one.
    // why: a member is kept with no revision of the blob it is given of. What is given of a blob is settled by its
    // link, and the members given are read of the members of a collection read of one input, so they are of
    // that input, whatever the table was filled with since.
    sqlMaking: sql`
      CREATE TABLE IF NOT EXISTS ${name} (
        input TEXT NOT NULL,
        ${columnOf()} TEXT NOT NULL
        ${columnsOf(rowSchema)},
        PRIMARY KEY (input, ${columnOf()})
      ) WITHOUT ROWID`,
    sqlKeepingRowsOf: ({ blob }) => sqlKeepingMembersGivenOf(blob),
    sqlKeepingMembersGivenOf,
  };
}

export const tableOfMembersGiven = (
  memberFunction: MemberFunction,
  membersGiven: Query,
  nameTable: NamingTable,
): MembersGivenTable =>
  tableOfMembersGivenOfEachBlob(memberFunction.object.link, nameTable, rowSchemaOf(membersGiven), (blob) =>
    memberFunction.membersGivenOf(blob),
  );

const rowsOfFunctionSchema = schema("Rows Of Function", { name: string(), rows: link<SchemaObject>() });

export function tableOfFunction(namedFunction: NamedFunction<SchemaObject>, nameTable: NamingTable): MembersGivenTable {
  const definition = encodeObject(rowsOfFunctionSchema, {
    name: namedFunction.name,
    rows: Reference.fromBlob(namedFunction.rows),
  }).link;
  return tableOfMembersGivenOfEachBlob(definition, nameTable, namedFunction.rows, async (blob) =>
    blob instanceof TaggedObject ? namedFunction.rowsGivenOf(await Closure.readFrom(blob)) : [],
  );
}

const linksOfObjectsName = verbatim("tables.links");

export const linksOfObjectsTable: FilledTable = {
  definition: encodeObject(schema("Links Of Objects", {}), {}).link,
  name: linksOfObjectsName,
  // why: a link is kept with no revision of the object that holds it. A snapshot holds the closure of each
  // of its objects, so what is reached of one of them is of the snapshot, whatever the table was filled with since.
  sqlMaking: sql`
    CREATE TABLE IF NOT EXISTS ${linksOfObjectsName} (
      object TEXT NOT NULL,
      link TEXT NOT NULL,
      PRIMARY KEY (object, link)
    ) WITHOUT ROWID`,
  async sqlKeepingRowsOf({ blob }) {
    const links = blob instanceof DecodedObject ? blob.links : [];
    return links.map((heldLink) => sql`INSERT OR IGNORE INTO ${linksOfObjectsName} VALUES (${blob.link}, ${heldLink})`);
  },
};
