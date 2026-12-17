import {
  Closure,
  DataObject,
  encodeObject,
  type Link,
  LinkValue,
  memberOf,
  type Reader,
  readBlob,
  type SchemaObject,
  type TaggedObject,
  taggedObjectOf,
  type ValueMap,
} from "@estoc/object";
import {
  type Blobs,
  committedBlobOf,
  committedBlobSchema,
  committedBlobs,
  type MemberFunction,
  type NamedFunction,
} from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { joined, quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, fieldNamesOf, rowSchemaOf } from "./columns.ts";
import { fieldValueOf } from "./field-value.ts";

export interface PutBlob {
  readonly link: Link<unknown>;
  readonly revision: number;
}

export interface FilledTable {
  readonly definition: Link<unknown>;
  readonly name: Sql;
  readonly sqlMaking: Sql;
  sqlKeepingRowsOf(blob: PutBlob, reader: Reader): Promise<Sql[]>;
}

export const tableUnder = (definition: Link<unknown>): Sql => sql`tables.${quoted(definition)}`;

/**
 * why: the column of a field is given no type, so that a number, a string and bytes are each kept as what they
 * are, and SQLite puts them in the order of their kind.
 */
const columnsOf = (rowSchema: SchemaObject | undefined): Sql =>
  joined(
    (rowSchema === undefined ? [] : fieldNamesOf(rowSchema)).map((fieldName) => sql`, ${columnOf(fieldName)}`),
    "",
  );

function valuesOf(rowSchema: SchemaObject | undefined, member: TaggedObject): Sql {
  if (rowSchema === undefined) return joined([], "");
  const data = new DataObject(member, rowSchema).data;
  return joined(
    fieldNamesOf(rowSchema).map((fieldName) => {
      const value = memberOf(data, fieldName);
      return sql`, ${value === undefined ? null : fieldValueOf(rowSchema, fieldName, value)}`;
    }),
    "",
  );
}

const committedBlobsDefinition = committedBlobs.query.object.link;

const committedBlobsName = tableUnder(committedBlobsDefinition);

export const committedBlobsTable: FilledTable = {
  definition: committedBlobsDefinition,
  name: committedBlobsName,
  sqlMaking: sql`
    CREATE TABLE IF NOT EXISTS ${committedBlobsName} (
      ${columnOf()} TEXT PRIMARY KEY
      ${columnsOf(committedBlobSchema)}
    ) WITHOUT ROWID`,
  async sqlKeepingRowsOf({ link: blob, revision }, reader) {
    const row = committedBlobOf(await readBlob(reader, blob), revision);
    return [
      sql`
        INSERT OR IGNORE INTO ${committedBlobsName} (${columnOf()} ${columnsOf(committedBlobSchema)})
        VALUES (${row.link} ${valuesOf(committedBlobSchema, row)})`,
    ];
  },
};

type MembersGivenOfBlob = (blob: Link<unknown>, reader: Reader) => Promise<readonly TaggedObject[]>;

function tableOfMembersGivenOfEachBlob(
  definition: Link<unknown>,
  rowSchema: SchemaObject | undefined,
  membersGivenOf: MembersGivenOfBlob,
): FilledTable {
  const name = tableUnder(definition);
  return {
    definition,
    name,
    // why: a member is kept under the blob it is given of beside its own link, since what reads the members
    // given of some blobs alone tells them by the blob, and a member may be given of more than one.
    // why: a member is kept with no revision of the blob it is given of. What is given of a blob is settled by its
    // link, and the members given are read of the members of a collection read at a snapshot, so they are of
    // that snapshot, whatever the table was filled with since.
    sqlMaking: sql`
      CREATE TABLE IF NOT EXISTS ${name} (
        input TEXT NOT NULL,
        ${columnOf()} TEXT NOT NULL
        ${columnsOf(rowSchema)},
        PRIMARY KEY (input, ${columnOf()})
      ) WITHOUT ROWID`,
    async sqlKeepingRowsOf({ link: blob }, reader) {
      const members = await membersGivenOf(blob, reader);
      return members.map(
        (member) => sql`
          INSERT OR IGNORE INTO ${name} (input, ${columnOf()} ${columnsOf(rowSchema)})
          VALUES (${blob}, ${member.link} ${valuesOf(rowSchema, member)})`,
      );
    },
  };
}

export const tableOfMembersGiven = (memberFunction: MemberFunction, membersGiven: Blobs): FilledTable =>
  tableOfMembersGivenOfEachBlob(memberFunction.object.link, rowSchemaOf(membersGiven), async (blob, reader) =>
    memberFunction.membersGivenOf(await readBlob(reader, blob)),
  );

/**
 * why: an object that the function throws on gives no rows, and the others are read, since anyone can
 * send an object that a function fails on.
 */
async function rowsGivenOf<F extends ValueMap>(
  namedFunction: NamedFunction<F>,
  closure: Closure<TaggedObject>,
): Promise<DataObject<F>[]> {
  const rows: DataObject<F>[] = [];
  try {
    for await (const row of namedFunction.rowsOfClosure(closure)) rows.push(row);
  } catch {
    return [];
  }
  return rows;
}

const rowsOfFunctionSchema = schema("Rows Of Function", { name: string(), rows: link<SchemaObject>() });

export function tableOfFunction(namedFunction: NamedFunction<ValueMap>): FilledTable {
  const definition = encodeObject(rowsOfFunctionSchema, {
    name: namedFunction.name,
    rows: new LinkValue(namedFunction.rows.link),
  }).link;
  return tableOfMembersGivenOfEachBlob(definition, namedFunction.rows, async (blob, reader) => {
    if (taggedObjectOf(await readBlob(reader, blob)) === undefined) return [];
    return rowsGivenOf(namedFunction, await Closure.readFrom(reader, blob));
  });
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
  async sqlKeepingRowsOf({ link: blob }, reader) {
    const links = taggedObjectOf(await readBlob(reader, blob))?.links ?? [];
    return links.map((heldLink) => sql`INSERT OR IGNORE INTO ${linksOfObjectsName} VALUES (${blob}, ${heldLink})`);
  },
};
