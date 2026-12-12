import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  memberOf,
  type Schema,
  type SchemaObject,
  type ValueMap,
} from "@estoc/object";
import type { FunctionName } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { joined, quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, fieldNamesOf } from "./columns.ts";
import { fieldValueOf } from "./field-value.ts";

export interface PlacedObject<F extends ValueMap> {
  readonly object: EncodedObject<F>;
  /** why: its count among the blobs in their order and not its rowid, since a snapshot is of a count of blobs. */
  readonly place: number;
}

export interface GivenRow<F extends ValueMap> {
  readonly input: Link<unknown>;
  readonly row: EncodedObject<F>;
  readonly place: number;
}

const rowsOfSchemaSchema = schema("Rows Of Schema", { rows: link<Schema>() });

const rowsOfFunctionSchema = schema("Rows Of Function", { name: string(), rows: link<Schema>() });

export const definitionOfSchema = (rowSchema: SchemaObject): Link<unknown> =>
  encodeObject(rowsOfSchemaSchema, { rows: new LinkValue(rowSchema.link) }).link;

export const definitionOfFunction = (name: FunctionName, rowSchema: SchemaObject): Link<unknown> =>
  encodeObject(rowsOfFunctionSchema, { name, rows: new LinkValue(rowSchema.link) }).link;

const tableUnder = (definition: Link<unknown>): Sql => sql`tables.${quoted(definition)}`;

export const tableOfSchema = (rowSchema: SchemaObject): Sql => tableUnder(definitionOfSchema(rowSchema));

export const tableOfFunction = (name: FunctionName, rowSchema: SchemaObject): Sql =>
  tableUnder(definitionOfFunction(name, rowSchema));

export const placedBlobsDefinition = encodeObject(schema("Placed Blobs", {}), {}).link;

export const placedBlobsTable = tableUnder(placedBlobsDefinition);

const columnsOf = (rowSchema: SchemaObject, column: (fieldName: string) => Sql): Sql =>
  joined(fieldNamesOf(rowSchema).map(column), "");

// why: the column of a field is given no type, so that a number, a string and bytes are each kept as what
// they are, and SQLite puts them in the order of their kind.
const sqlMaking = (table: Sql, rowSchema: SchemaObject): Sql => sql`
  CREATE TABLE IF NOT EXISTS ${table} (
    ${columnOf()} TEXT PRIMARY KEY,
    place INTEGER NOT NULL
    ${columnsOf(rowSchema, (fieldName) => sql`, ${columnOf(fieldName)}`)}
  ) WITHOUT ROWID`;

const valuesOf = <F extends ValueMap>(rowSchema: SchemaObject<F>, { data }: EncodedObject<F>): Sql =>
  joined(
    fieldNamesOf(rowSchema).map((fieldName) => {
      const value = memberOf(data, fieldName);
      return sql`, ${value === undefined ? null : fieldValueOf(rowSchema, fieldName, value)}`;
    }),
    "",
  );

const sqlPlacing = <F extends ValueMap>(
  table: Sql,
  rowSchema: SchemaObject<F>,
  { object, place }: PlacedObject<F>,
): Sql => sql`
  INSERT OR IGNORE INTO ${table} (${columnOf()}, place ${columnsOf(rowSchema, (fieldName) => sql`, ${columnOf(fieldName)}`)})
  VALUES (${object.link}, ${place} ${valuesOf(rowSchema, object)})`;

/**
 * why: a row is kept under the blob it is given of beside its own link, since what reads the rows
 * of some blobs alone tells them by the blob, and a row may be given of more than one.
 */
const sqlMakingOfFunction = (name: FunctionName, rowSchema: SchemaObject): Sql => sql`
  CREATE TABLE IF NOT EXISTS ${tableOfFunction(name, rowSchema)} (
    input TEXT NOT NULL,
    ${columnOf()} TEXT NOT NULL,
    place INTEGER NOT NULL
    ${columnsOf(rowSchema, (fieldName) => sql`, ${columnOf(fieldName)}`)},
    PRIMARY KEY (input, ${columnOf()})
  ) WITHOUT ROWID`;

const sqlGiving = <F extends ValueMap>(
  name: FunctionName,
  rowSchema: SchemaObject<F>,
  { input, row, place }: GivenRow<F>,
) => sql`
  INSERT OR IGNORE INTO ${tableOfFunction(name, rowSchema)} (input, ${columnOf()}, place ${columnsOf(rowSchema, (fieldName) => sql`, ${columnOf(fieldName)}`)})
  VALUES (${input}, ${row.link}, ${place} ${valuesOf(rowSchema, row)})`;

export const linksOfBlobsDefinition = encodeObject(schema("Links Of Blobs", {}), {}).link;

export const linksOfBlobsTable = verbatim("tables.links");

/**
 * why: a link is kept with no place of the blob that holds it. A snapshot holds the closure of each
 * of its blobs, so what is reached of one of them is of the snapshot, whatever the table was filled with since.
 */
const sqlMakingLinks = sql`
  CREATE TABLE IF NOT EXISTS ${linksOfBlobsTable} (
    blob TEXT NOT NULL,
    link TEXT NOT NULL,
    PRIMARY KEY (blob, link)
  ) WITHOUT ROWID`;

export function* sqlFilling(definition: Link<unknown>, blobCount: number, kept: Iterable<Sql>): Iterable<Sql> {
  // why: the count goes first, so the transaction starts by writing and waits for another connection that
  // is writing to the file; one that starts by reading is refused as it comes to write.
  yield sql`
    INSERT INTO tables.filled VALUES (${definition}, ${blobCount})
    ON CONFLICT (definition) DO UPDATE SET blobCount = max(blobCount, excluded.blobCount)`;
  yield* kept;
}

export function* sqlPlacingEach<F extends ValueMap>(
  table: Sql,
  rowSchema: SchemaObject<F>,
  placedObjects: Iterable<PlacedObject<F>>,
): Iterable<Sql> {
  yield sqlMaking(table, rowSchema);
  for (const placedObject of placedObjects) yield sqlPlacing(table, rowSchema, placedObject);
}

export function* sqlGivingEach<F extends ValueMap>(
  name: FunctionName,
  rowSchema: SchemaObject<F>,
  givenRows: Iterable<GivenRow<F>>,
): Iterable<Sql> {
  yield sqlMakingOfFunction(name, rowSchema);
  for (const givenRow of givenRows) yield sqlGiving(name, rowSchema, givenRow);
}

export function* sqlKeepingLinks(linksByBlob: ReadonlyMap<Link<unknown>, Iterable<Link<unknown>>>): Iterable<Sql> {
  yield sqlMakingLinks;
  for (const [blob, links] of linksByBlob)
    for (const link of links) yield sql`INSERT OR IGNORE INTO ${linksOfBlobsTable} VALUES (${blob}, ${link})`;
}
