import {
  Closure,
  encodeObject,
  type Link,
  LinkValue,
  memberOf,
  type Reader,
  readBlob,
  type SchemaObject,
  type TypedObject,
  type UntypedObject,
  untypedObjectOf,
  type ValueMap,
} from "@estoc/object";
import {
  type MemberFunction,
  type Members,
  type NamedFunction,
  placedBlobOf,
  placedBlobSchema,
  rowMembersOf,
} from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { joined, quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, fieldNamesOf, fieldNamesOfMembers } from "./columns.ts";
import { fieldValueOf } from "./field-value.ts";

export interface FilledTable {
  readonly definition: Link<unknown>;
  readonly name: Sql;
  readonly sqlMaking: Sql;
  /**
   * why: `place` is the count of the blob among the blobs in their order and not its rowid, since a
   * snapshot is of a count of blobs.
   */
  sqlKeepingRowsOf(blob: Link<unknown>, place: number, reader: Reader): Promise<Sql[]>;
}

const tableUnder = (definition: Link<unknown>): Sql => sql`tables.${quoted(definition)}`;

/**
 * why: the column of a field is given no type, so that a number, a string and bytes are each kept as what they
 * are, and SQLite puts them in the order of their kind.
 */
const columnsOf = (members: Members): Sql =>
  joined(
    fieldNamesOfMembers(members).map((fieldName) => sql`, ${columnOf(fieldName)}`),
    "",
  );

function valuesOf(members: Members, { data }: UntypedObject): Sql {
  if (members.of !== "rows") return joined([], "");
  const { rowSchema } = members;
  return joined(
    fieldNamesOf(rowSchema).map((fieldName) => {
      const value = memberOf(data, fieldName);
      return sql`, ${value === undefined ? null : fieldValueOf(rowSchema, fieldName, value)}`;
    }),
    "",
  );
}

const placedBlobMembers = rowMembersOf(placedBlobSchema);

const placedBlobsDefinition = encodeObject(schema("Placed Blobs", {}), {}).link;

const placedBlobsName = tableUnder(placedBlobsDefinition);

export const placedBlobsTable: FilledTable = {
  definition: placedBlobsDefinition,
  name: placedBlobsName,
  sqlMaking: sql`
    CREATE TABLE IF NOT EXISTS ${placedBlobsName} (
      ${columnOf()} TEXT PRIMARY KEY,
      place INTEGER NOT NULL
      ${columnsOf(placedBlobMembers)}
    ) WITHOUT ROWID`,
  async sqlKeepingRowsOf(blob, place, reader) {
    const row = placedBlobOf(await readBlob(reader, blob), place);
    return [
      sql`
        INSERT OR IGNORE INTO ${placedBlobsName} (${columnOf()}, place ${columnsOf(placedBlobMembers)})
        VALUES (${row.link}, ${place} ${valuesOf(placedBlobMembers, row)})`,
    ];
  },
};

type MembersGivenOfBlob = (blob: Link<unknown>, reader: Reader) => Promise<readonly UntypedObject[]>;

function tableOfMembersGivenOfEachBlob(
  definition: Link<unknown>,
  membersGiven: Members,
  membersGivenOf: MembersGivenOfBlob,
): FilledTable {
  const name = tableUnder(definition);
  return {
    definition,
    name,
    // why: a member is kept under the blob it is given of beside its own link, since what reads the members
    // given of some blobs alone tells them by the blob, and a member may be given of more than one.
    // why: a member is kept with no place of the blob it is given of. What is given of a blob is settled by its
    // link, and the members given are read of the members of a collection read at a snapshot, so they are of
    // that snapshot, whatever the table was filled with since.
    sqlMaking: sql`
      CREATE TABLE IF NOT EXISTS ${name} (
        input TEXT NOT NULL,
        ${columnOf()} TEXT NOT NULL
        ${columnsOf(membersGiven)},
        PRIMARY KEY (input, ${columnOf()})
      ) WITHOUT ROWID`,
    async sqlKeepingRowsOf(blob, _place, reader) {
      const given = await membersGivenOf(blob, reader);
      return given.map(
        (member) => sql`
          INSERT OR IGNORE INTO ${name} (input, ${columnOf()} ${columnsOf(membersGiven)})
          VALUES (${blob}, ${member.link} ${valuesOf(membersGiven, member)})`,
      );
    },
  };
}

export const tableOfMembersGiven = (memberFunction: MemberFunction): FilledTable =>
  tableOfMembersGivenOfEachBlob(memberFunction.object.link, memberFunction.membersGiven, async (blob, reader) =>
    memberFunction.membersGivenOf(await readBlob(reader, blob)),
  );

/**
 * why: an object that the function throws on gives no rows, and the others are read, since anyone can
 * send an object that a function fails on.
 */
async function rowsGivenOf<F extends ValueMap>(
  namedFunction: NamedFunction<F>,
  closure: Closure<UntypedObject>,
): Promise<TypedObject<F>[]> {
  const rows: TypedObject<F>[] = [];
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
  return tableOfMembersGivenOfEachBlob(definition, rowMembersOf(namedFunction.rows), async (blob, reader) => {
    if (untypedObjectOf(await readBlob(reader, blob)) === undefined) return [];
    return rowsGivenOf(namedFunction, await Closure.readFrom(reader, blob));
  });
}

const linksOfObjectsName = verbatim("tables.links");

export const linksOfObjectsTable: FilledTable = {
  definition: encodeObject(schema("Links Of Objects", {}), {}).link,
  name: linksOfObjectsName,
  // why: a link is kept with no place of the object that holds it. A snapshot holds the closure of each
  // of its objects, so what is reached of one of them is of the snapshot, whatever the table was filled with since.
  sqlMaking: sql`
    CREATE TABLE IF NOT EXISTS ${linksOfObjectsName} (
      object TEXT NOT NULL,
      link TEXT NOT NULL,
      PRIMARY KEY (object, link)
    ) WITHOUT ROWID`,
  async sqlKeepingRowsOf(blob, _place, reader) {
    const links = untypedObjectOf(await readBlob(reader, blob))?.links ?? [];
    return links.map((heldLink) => sql`INSERT OR IGNORE INTO ${linksOfObjectsName} VALUES (${blob}, ${heldLink})`);
  },
};
