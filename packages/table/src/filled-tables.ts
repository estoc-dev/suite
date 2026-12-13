import {
  Closure,
  encodeObject,
  type Link,
  LinkValue,
  memberOf,
  type Reader,
  readBlob,
  readObjectFitting,
  type SchemaObject,
  type TypedObject,
  type UntypedObject,
  untypedObjectOf,
  type ValueMap,
} from "@estoc/object";
import { type NamedFunction, placedBlobOf, placedBlobSchema } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { joined, quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, fieldNamesOf } from "./columns.ts";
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

const columnsOf = (rowSchema: SchemaObject): Sql =>
  joined(
    fieldNamesOf(rowSchema).map((fieldName) => sql`, ${columnOf(fieldName)}`),
    "",
  );

const valuesOf = <F extends ValueMap>(rowSchema: SchemaObject<F>, { data }: TypedObject<F>): Sql =>
  joined(
    fieldNamesOf(rowSchema).map((fieldName) => {
      const value = memberOf(data, fieldName);
      return sql`, ${value === undefined ? null : fieldValueOf(rowSchema, fieldName, value)}`;
    }),
    "",
  );

type RowOfBlob<F extends ValueMap> = (
  blob: Link<unknown>,
  place: number,
  reader: Reader,
) => Promise<TypedObject<F> | undefined>;

function tableOfOneRowOfEachBlob<F extends ValueMap>(
  definition: Link<unknown>,
  rowSchema: SchemaObject<F>,
  rowOf: RowOfBlob<F>,
): FilledTable {
  const name = tableUnder(definition);
  return {
    definition,
    name,
    // why: the column of a field is given no type, so that a number, a string and bytes are each kept as what
    // they are, and SQLite puts them in the order of their kind.
    sqlMaking: sql`
      CREATE TABLE IF NOT EXISTS ${name} (
        ${columnOf()} TEXT PRIMARY KEY,
        place INTEGER NOT NULL
        ${columnsOf(rowSchema)}
      ) WITHOUT ROWID`,
    async sqlKeepingRowsOf(blob, place, reader) {
      const row = await rowOf(blob, place, reader);
      if (row === undefined) return [];
      return [
        sql`
          INSERT OR IGNORE INTO ${name} (${columnOf()}, place ${columnsOf(rowSchema)})
          VALUES (${row.link}, ${place} ${valuesOf(rowSchema, row)})`,
      ];
    },
  };
}

const rowsOfSchemaSchema = schema("Rows Of Schema", { rows: link<SchemaObject>() });

export const tableOfSchema = (rowSchema: SchemaObject): FilledTable =>
  tableOfOneRowOfEachBlob(
    encodeObject(rowsOfSchemaSchema, { rows: new LinkValue(rowSchema.link) }).link,
    rowSchema,
    (blob, _place, reader) => readObjectFitting(reader, blob, rowSchema),
  );

export const placedBlobsTable = tableOfOneRowOfEachBlob(
  encodeObject(schema("Placed Blobs", {}), {}).link,
  placedBlobSchema,
  async (blob, place, reader) => placedBlobOf(await readBlob(reader, blob), place),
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
  const rowSchema = namedFunction.rows;
  const definition = encodeObject(rowsOfFunctionSchema, {
    name: namedFunction.name,
    rows: new LinkValue(rowSchema.link),
  }).link;
  const name = tableUnder(definition);
  return {
    definition,
    name,
    // why: a row is kept under the blob it is given of beside its own link, since what reads the rows
    // of some blobs alone tells them by the blob, and a row may be given of more than one.
    sqlMaking: sql`
      CREATE TABLE IF NOT EXISTS ${name} (
        input TEXT NOT NULL,
        ${columnOf()} TEXT NOT NULL,
        place INTEGER NOT NULL
        ${columnsOf(rowSchema)},
        PRIMARY KEY (input, ${columnOf()})
      ) WITHOUT ROWID`,
    async sqlKeepingRowsOf(blob, place, reader) {
      if (untypedObjectOf(await readBlob(reader, blob)) === undefined) return [];
      const rows = await rowsGivenOf(namedFunction, await Closure.readFrom(reader, blob));
      return rows.map(
        (row) => sql`
          INSERT OR IGNORE INTO ${name} (input, ${columnOf()}, place ${columnsOf(rowSchema)})
          VALUES (${blob}, ${row.link}, ${place} ${valuesOf(rowSchema, row)})`,
      );
    },
  };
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
