import {
  decodeSchemaObject,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  memberOf,
  type Schema,
  type SchemaObject,
  type ValueMap,
} from "@estoc/object";
import {
  type FunctionName,
  type LinkData,
  type PlacedBlobData,
  placedBlobSchema,
  type RowsExpression,
  type RowsOfEachGroup,
  type RowsUnion,
  rowsLinkedAt,
  type TakenField,
  type TakenValue,
} from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { firstBlobs } from "@estoc/store";
import {
  attachDerivedDatabase,
  joined,
  quoted,
  runInTransactionOn,
  runOn,
  type Sql,
  type SqliteConnection,
  type SqliteDatabase,
  type SqliteValue,
  sql,
  verbatim,
} from "@estoc/store/sqlite";
import { type GroupRows, groupsReadBy, readsFieldsBesideLinks } from "./expression.ts";
import { fieldValueOf, valueKeptAs } from "./field-value.ts";

export interface Row {
  readonly source: Link<unknown>;
  readonly data: ValueMap;
}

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

const definitionOf = (rowSchema: SchemaObject): Link<unknown> =>
  encodeObject(rowsOfSchemaSchema, { rows: new LinkValue(rowSchema.link) }).link;

const definitionOfFunction = (name: FunctionName, rowSchema: SchemaObject): Link<unknown> =>
  encodeObject(rowsOfFunctionSchema, { name, rows: new LinkValue(rowSchema.link) }).link;

const tableUnder = (definition: Link<unknown>): Sql => sql`tables.${quoted(definition)}`;

const nameOf = (rowSchema: SchemaObject): Sql => tableUnder(definitionOf(rowSchema));

const placedBlobsDefinition = encodeObject(schema("Placed Blobs", {}), {}).link;

const placedBlobsTable = tableUnder(placedBlobsDefinition);

const nameOfFunction = (name: FunctionName, rowSchema: SchemaObject): Sql =>
  tableUnder(definitionOfFunction(name, rowSchema));

const fieldNamesOf = ({ fields }: SchemaObject): string[] => Object.keys(fields);

/**
 * - why: named by the array of the fields that lead from the row to the value, an empty one for the link of
 *   the row, and what a table adds to a row is named by no array. So a field may have any name.
 * - why: letters of upper case are escaped, since SQLite takes two names of columns for one where they differ
 *   in the case of ASCII letters alone.
 */
const columnNameOf = (...fieldNames: readonly string[]): string =>
  JSON.stringify(fieldNames).replace(/[A-Z]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, "0")}`);

const columnOf = (...fieldNames: readonly string[]): Sql => quoted(columnNameOf(...fieldNames));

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
  CREATE TABLE IF NOT EXISTS ${nameOfFunction(name, rowSchema)} (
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
  INSERT OR IGNORE INTO ${nameOfFunction(name, rowSchema)} (input, ${columnOf()}, place ${columnsOf(rowSchema, (fieldName) => sql`, ${columnOf(fieldName)}`)})
  VALUES (${input}, ${row.link}, ${place} ${valuesOf(rowSchema, row)})`;

const linksOfBlobsDefinition = encodeObject(schema("Links Of Blobs", {}), {}).link;

/**
 * why: a link is kept with no place of the blob that holds it. A snapshot holds the closure of each
 * of its blobs, so what is reached of one of them is of the snapshot, whatever the table was filled with since.
 */
const sqlMakingLinks = sql`
  CREATE TABLE IF NOT EXISTS tables.links (
    blob TEXT NOT NULL,
    link TEXT NOT NULL,
    PRIMARY KEY (blob, link)
  ) WITHOUT ROWID`;

function* sqlFilling(definition: Link<unknown>, blobCount: number, kept: Iterable<Sql>): Iterable<Sql> {
  // why: the count goes first, so the transaction starts by writing and waits for another connection that
  // is writing to the file; one that starts by reading is refused as it comes to write.
  yield sql`
    INSERT INTO tables.filled VALUES (${definition}, ${blobCount})
    ON CONFLICT (definition) DO UPDATE SET blobCount = max(blobCount, excluded.blobCount)`;
  yield* kept;
}

function* sqlPlacingEach<F extends ValueMap>(
  table: Sql,
  rowSchema: SchemaObject<F>,
  placedObjects: Iterable<PlacedObject<F>>,
): Iterable<Sql> {
  yield sqlMaking(table, rowSchema);
  for (const placedObject of placedObjects) yield sqlPlacing(table, rowSchema, placedObject);
}

function* sqlGivingEach<F extends ValueMap>(
  name: FunctionName,
  rowSchema: SchemaObject<F>,
  givenRows: Iterable<GivenRow<F>>,
): Iterable<Sql> {
  yield sqlMakingOfFunction(name, rowSchema);
  for (const givenRow of givenRows) yield sqlGiving(name, rowSchema, givenRow);
}

function* sqlKeepingLinks(linksByBlob: ReadonlyMap<Link<unknown>, Iterable<Link<unknown>>>): Iterable<Sql> {
  yield sqlMakingLinks;
  for (const [blob, links] of linksByBlob)
    for (const link of links) yield sql`INSERT OR IGNORE INTO tables.links VALUES (${blob}, ${link})`;
}

const linkFunctionName = "link_of_object";

function linkOfObject([schemaBytes, ...fieldValues]: readonly SqliteValue[]): SqliteValue {
  const rowSchema = decodeSchemaObject(schemaBytes as Uint8Array);
  const kept = Object.fromEntries(
    fieldNamesOf(rowSchema).map((fieldName, at) => [columnNameOf(fieldName), fieldValues[at] ?? null]),
  );
  return encodeObject(rowSchema, dataOf(rowSchema, kept)).link;
}

/**
 * why: worked out in the statement, so what compares, joins at or takes the link of a row given of
 * others reads it there, as it does that of an object.
 */
function sqlLinked({ rowSchema }: RowsExpression, rows: Sql): Sql {
  const fields = fieldNamesOf(rowSchema).map((fieldName) => sql`, derived.${columnOf(fieldName)}`);
  return sql`
    SELECT ${verbatim(linkFunctionName)}(${rowSchema.bytes} ${joined(fields, "")}) AS ${columnOf()}, derived.*
    FROM (${rows}) derived`;
}

type RowsPutTogether = RowsUnion<RowsExpression> | RowsOfEachGroup<RowsExpression>;

const columnsPutTogetherBy = (rows: RowsPutTogether): Sql[] => [
  columnOf(),
  ...fieldNamesOf(rows.rowSchema).flatMap((fieldName) => [
    columnOf(fieldName),
    ...columnsBesideLinkAt(rows, fieldName),
  ]),
];

/**
 * why: each node of the expression is written once, at the head of the statement, and the places reading it go by
 * its name. Written into each place, the statement would hold a copy of the node for each, which SQLite works out
 * apart; under one name, SQLite can choose to work it out once.
 */
class Statement {
  readonly blobCount: number;
  readonly #names = new Map<RowsExpression, Sql>();
  readonly #keyColumns = new Map<GroupRows, Sql>();
  readonly #definitions: Sql[] = [];

  private constructor(blobCount: number) {
    this.blobCount = blobCount;
  }

  static sqlReading(rows: RowsExpression, blobCount: number, columns: Sql): Sql {
    const statement = new Statement(blobCount);
    const name = statement.nameRows(rows);
    return sql`WITH ${joined(statement.#definitions, ", ")} SELECT ${columns} FROM ${name}`;
  }

  nameRows(rows: RowsExpression): Sql {
    const existingName = this.#names.get(rows);
    if (existingName !== undefined) return existingName;
    const definition = sqlRowsOf(rows, this);
    const name = quoted(`_rows${this.#names.size}`);
    this.#names.set(rows, name);
    this.#definitions.push(sql`${name} AS (${definition})`);
    return name;
  }

  /** why: named of the group alone and not of where it is read, so a node is written once wherever it is read. */
  keyColumnOf(group: GroupRows): Sql {
    const column = this.#keyColumns.get(group) ?? verbatim(`group${this.#keyColumns.size}`);
    this.#keyColumns.set(group, column);
    return column;
  }
}

const keysOf = (statement: Statement, groups: readonly GroupRows[], row: Sql): Sql[] =>
  groups.map((group) => sql`${row}.${statement.keyColumnOf(group)}`);

type JoinedRows = Extract<RowsExpression, { readonly of: "rowsJoinedAt" }>;

type ReachedRows = Extract<RowsExpression, { readonly of: "rowsReached" }>;

type OrderedRows = Extract<RowsExpression, { readonly of: "rowsOrderedBy" }>;

function columnsBesideLinkAt(rows: RowsExpression, field: string): Sql[] {
  const rowsLinked = rowsLinkedAt(rows, field);
  if (rowsLinked === undefined) return [];
  return fieldNamesOf(rowsLinked.rowSchema).map((fieldName) => columnOf(field, fieldName));
}

function fieldNamesTo(taken: TakenValue): readonly string[] {
  switch (taken.take) {
    case "link":
      return [];
    case "field":
      return [taken.name];
    case "fieldAt":
      return [taken.link, taken.name];
  }
}

/**
 * why: the fields of a row linked to go beside its link, so what takes a field of it, or reads the rows
 * linked to, reads them of the same statement.
 */
const columnsLinkedAt = (linkName: string, { rowSchema }: RowsExpression, row: Sql): Sql[] => [
  sql`${row}.${columnOf()} AS ${columnOf(linkName)}`,
  ...fieldNamesOf(rowSchema).map((fieldName) => sql`${row}.${columnOf(fieldName)} AS ${columnOf(linkName, fieldName)}`),
];

type RowsJoinedBySame = Extract<RowsExpression, { readonly of: "rowsJoinedWhere" | "rowsLeftJoinedWhere" }>;

const [leftRow, rightRow] = [verbatim("leftRow"), verbatim("rightRow")];

interface KeysJoined {
  readonly columns: readonly Sql[];
  readonly conditions: readonly Sql[];
}

/** why: a row of one group is joined to those of the same group alone, where the two sides read the rows of one. */
function keysJoinedOf(left: RowsExpression, right: RowsExpression, statement: Statement): KeysJoined {
  const [groupsOnLeft, groupsOnRight] = [groupsReadBy(left), groupsReadBy(right)];
  const [groupsOfBoth, groupsOnRightAlone] = [
    groupsOnRight.filter((group) => groupsOnLeft.includes(group)),
    groupsOnRight.filter((group) => !groupsOnLeft.includes(group)),
  ];
  return {
    columns: [...keysOf(statement, groupsOnLeft, leftRow), ...keysOf(statement, groupsOnRightAlone, rightRow)],
    conditions: groupsOfBoth.map(
      (group) => sql`rightRow.${statement.keyColumnOf(group)} = leftRow.${statement.keyColumnOf(group)}`,
    ),
  };
}

function sqlRowsJoined(expression: JoinedRows, statement: Statement): Sql {
  const { left, field, right } = expression;
  const keys = keysJoinedOf(left, right, statement);
  const columns = [
    ...columnsLinkedAt("left", left, leftRow),
    ...columnsLinkedAt("right", right, rightRow),
    ...keys.columns,
  ];
  const linked = joined([sql`rightRow.${columnOf()} = leftRow.${columnOf(field)}`, ...keys.conditions], " AND ");
  return sql`
    SELECT ${joined(columns, ", ")}
    FROM ${statement.nameRows(left)} leftRow
    JOIN ${statement.nameRows(right)} rightRow ON ${linked}`;
}

function sqlRowsReached({ left, field, reach }: ReachedRows, statement: Statement): Sql {
  const leftRows = statement.nameRows(left);
  const columns = [
    ...columnsLinkedAt("left", left, leftRow),
    sql`reached.link AS ${columnOf("right")}`,
    ...keysOf(statement, groupsReadBy(left), leftRow),
  ];
  return sql`
    SELECT ${joined(columns, ", ")}
    FROM ${leftRows} leftRow
    JOIN (${reach === "links" ? sqlLinksOfBlobs : sqlClosuresLinkedAt(leftRows, field)}) reached
      ON reached.blob = leftRow.${columnOf(field)}`;
}

function sqlRowsJoinedBySame(expression: RowsJoinedBySame, statement: Statement): Sql {
  const { left, right, same } = expression;
  const keys = keysJoinedOf(left, right, statement);
  const columns = [
    ...columnsLinkedAt("left", left, leftRow),
    ...columnsLinkedAt("right", right, rightRow),
    ...keys.columns,
  ];
  const holdingSame = same.map(
    ([field, rightField]) => sql`rightRow.${columnOf(rightField)} = leftRow.${columnOf(field)}`,
  );
  return sql`
    SELECT ${joined(columns, ", ")}
    FROM ${statement.nameRows(left)} leftRow
    ${verbatim(expression.of === "rowsLeftJoinedWhere" ? "LEFT JOIN" : "JOIN")} ${statement.nameRows(right)} rightRow
      ON ${joined([...holdingSame, ...keys.conditions], " AND ")}`;
}

const sqlLinksOfBlobs = sql`SELECT blob, link FROM tables.links`;

const sqlClosuresLinkedAt = (rows: Sql, field: string): Sql => sql`
  WITH RECURSIVE closure (blob, link) AS (
    SELECT linking.${columnOf(field)}, linking.${columnOf(field)} FROM ${rows} linking
    UNION
    SELECT closure.blob, held.link FROM closure JOIN tables.links held ON held.blob = closure.link
  )
  SELECT blob, link FROM closure`;

/**
 * why: rows that hold the same under each field of `by` go by their other fields, so they are in one
 * order each time they are read. They go by their links last, as a schema may have no field to go by.
 */
function sqlRowsOrdered({ rows, by }: OrderedRows, statement: Statement): Sql {
  const others = fieldNamesOf(rows.rowSchema).filter((name) => by.every(({ field }) => field !== name));
  // why: a column is named with its table, as SQLite may take a name in quotes that no column has for a string.
  const values = [
    ...by.map(({ field, direction }) =>
      direction === "descending" ? sql`ordered.${columnOf(field)} DESC` : sql`ordered.${columnOf(field)}`,
    ),
    ...others.map((field) => sql`ordered.${columnOf(field)}`),
  ];
  const order = joined([...values, sql`ordered.${columnOf()}`], ", ");
  const keys = keysOf(statement, groupsReadBy(rows), verbatim("ordered"));
  const groups = keys.length === 0 ? sql`` : sql`PARTITION BY ${joined(keys, ", ")} `;
  const columns = [
    sql`row_number() OVER (${groups}ORDER BY ${order}) - 1 AS ${columnOf("index")}`,
    ...columnsLinkedAt("row", rows, verbatim("ordered")),
    ...keys,
  ];
  return sql`SELECT ${joined(columns, ", ")} FROM ${statement.nameRows(rows)} ordered`;
}

type RowsOfItems = Extract<RowsExpression, { readonly of: "rowsOfItemsAt" }>;

function sqlItemsOf({ rows, field }: RowsOfItems, statement: Statement): Sql {
  const columns = [
    ...columnsLinkedAt("row", rows, verbatim("opened")),
    sql`held.key AS ${columnOf("index")}`,
    sql`held.value AS ${columnOf("item")}`,
    ...keysOf(statement, groupsReadBy(rows), verbatim("opened")),
  ];
  return sql`
    SELECT ${joined(columns, ", ")}
    FROM ${statement.nameRows(rows)} opened
    JOIN json_each(opened.${columnOf(field)}) held`;
}

function sqlRowsBesideLinks(links: RowsExpression<LinkData>, rowSchema: SchemaObject, statement: Statement): Sql {
  const columns = [
    sql`linking.${columnOf("link")} AS ${columnOf()}`,
    ...fieldNamesOf(rowSchema).map(
      (fieldName) => sql`linking.${columnOf("link", fieldName)} AS ${columnOf(fieldName)}`,
    ),
    ...keysOf(statement, groupsReadBy(links), verbatim("linking")),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(links)} linking`;
}

type RowsOfSchema = Extract<RowsExpression, { readonly of: "rowsOf" }>;

function sqlRowsOfSchema(expression: RowsOfSchema, statement: Statement): Sql {
  const { links, rowSchema } = expression;
  if (readsFieldsBesideLinks(expression)) return sqlRowsBesideLinks(links, rowSchema, statement);
  const held = sql`SELECT * FROM ${nameOf(rowSchema)} WHERE place <= ${statement.blobCount}`;
  if (links.of === "heldBlobs") return held;
  const columns = [sql`linked.*`, ...keysOf(statement, groupsReadBy(links), verbatim("linkRow"))];
  return sql`
    SELECT ${joined(columns, ", ")} FROM (${held}) linked
    JOIN (${sqlLinksHeldBy(links, statement)}) linkRow ON linkRow.${columnOf()} = linked.${columnOf()}`;
}

type RowsTaken = Extract<RowsExpression, { readonly of: "rowsTaking" }>;

function columnsTakenBy(expression: RowsTaken, [rowField, taken]: TakenField): Sql[] {
  const fieldNames = fieldNamesTo(taken);
  const columnTaken = sql`read.${columnOf(...fieldNames)} AS ${columnOf(rowField)}`;
  const rowsLinked = rowsLinkedAt(expression, rowField);
  if (rowsLinked === undefined || taken.take === "fieldAt") return [columnTaken];
  return [
    columnTaken,
    ...fieldNamesOf(rowsLinked.rowSchema).map(
      (fieldName) => sql`read.${columnOf(...fieldNames, fieldName)} AS ${columnOf(rowField, fieldName)}`,
    ),
  ];
}

function sqlRowsTaken(expression: RowsTaken, statement: Statement): Sql {
  const columns = [
    ...expression.taken.flatMap((taken) => columnsTakenBy(expression, taken)),
    ...keysOf(statement, groupsReadBy(expression), verbatim("read")),
  ];
  // why: a row is the object its fields are written to, so rows that hold the same under each field are one row.
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(expression.rows)} read`;
}

const sqlHeldBlobs = (blobCount: number): Sql =>
  sql`SELECT link AS ${columnOf("link")} FROM (${firstBlobs(blobCount)})`;

const sqlPlacedBlobs = (blobCount: number): Sql => sql`SELECT * FROM ${placedBlobsTable} WHERE place <= ${blobCount}`;

function sqlLinksHeldBy(links: RowsExpression<LinkData>, statement: Statement): Sql {
  const columns = [
    sql`linking.${columnOf("link")} AS ${columnOf()}`,
    ...keysOf(statement, groupsReadBy(links), verbatim("linking")),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(links)} linking`;
}

type RowsOfFunction = Extract<RowsExpression, { readonly of: "rowsOfFunction" }>;

function sqlRowsOfFunction({ links, name, rowSchema }: RowsOfFunction, statement: Statement): Sql {
  const given = sql`${nameOfFunction(name, rowSchema)} given`;
  const fields = [
    sql`given.${columnOf()}`,
    ...fieldNamesOf(rowSchema).map((fieldName) => sql`given.${columnOf(fieldName)}`),
  ];
  if (links.of === "heldBlobs")
    return sql`SELECT DISTINCT ${joined(fields, ", ")} FROM ${given} WHERE given.place <= ${statement.blobCount}`;
  const columns = [...fields, ...keysOf(statement, groupsReadBy(links), verbatim("linkRow"))];
  return sql`
    SELECT DISTINCT ${joined(columns, ", ")} FROM ${given}
    JOIN (${sqlLinksHeldBy(links, statement)}) linkRow ON linkRow.${columnOf()} = given.input
    WHERE given.place <= ${statement.blobCount}`;
}

type RowsOfObjects = Extract<RowsExpression, { readonly of: "rowsOfObjects" }>;

function sqlObjectsOf({ links }: RowsOfObjects, statement: Statement): Sql {
  const fields = [sql`placed.${columnOf("schema")}`, sql`placed.${columnOf("blob")} AS ${columnOf("object")}`];
  const placed = sql`(${sqlPlacedBlobs(statement.blobCount)}) placed`;
  if (links.of === "heldBlobs")
    return sql`SELECT ${joined(fields, ", ")} FROM ${placed} WHERE placed.${columnOf("schema")} IS NOT NULL`;
  const columns = [...fields, ...keysOf(statement, groupsReadBy(links), verbatim("linkRow"))];
  return sql`
    SELECT DISTINCT ${joined(columns, ", ")} FROM ${placed}
    JOIN (${sqlLinksHeldBy(links, statement)}) linkRow ON linkRow.${columnOf()} = placed.${columnOf("blob")}
    WHERE placed.${columnOf("schema")} IS NOT NULL`;
}

function sqlRowsPutTogether(expression: RowsPutTogether, rows: readonly Sql[], statement: Statement): Sql {
  // why: the columns are named, as a union takes them by their places, and rows taken of others have theirs
  // in the order they were told. The key of a group whose rows are all put together here is left out, so a
  // row that two groups give is one row.
  const columns = joined(
    [
      ...columnsPutTogetherBy(expression).map((column) => sql`given.${column}`),
      ...keysOf(statement, groupsReadBy(expression), verbatim("given")),
    ],
    ", ",
  );
  return joined(
    rows.map((each) => sql`SELECT DISTINCT ${columns} FROM ${each} given`),
    " UNION ",
  );
}

function sqlRowsOf(expression: RowsExpression, statement: Statement): Sql {
  switch (expression.of) {
    case "heldBlobs":
      return sqlLinked(expression, sqlHeldBlobs(statement.blobCount));
    case "placedBlobs":
      return sqlPlacedBlobs(statement.blobCount);
    case "rowsOf":
      return sqlRowsOfSchema(expression, statement);
    case "rowsOfFunction":
      return sqlRowsOfFunction(expression, statement);
    case "rowsOfObjects":
      return sqlLinked(expression, sqlObjectsOf(expression, statement));
    case "rowsUnion":
      return sqlRowsPutTogether(
        expression,
        expression.rows.map((rows) => statement.nameRows(rows)),
        statement,
      );
    case "rowsOfEachGroup":
      return sqlRowsPutTogether(expression, [statement.nameRows(expression.rows)], statement);
    case "rowsTaking":
      return sqlLinked(expression, sqlRowsTaken(expression, statement));
    case "rowsJoinedAt":
      return sqlLinked(expression, sqlRowsJoined(expression, statement));
    case "rowsReached":
      return sqlLinked(expression, sqlRowsReached(expression, statement));
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
      return sqlLinked(expression, sqlRowsJoinedBySame(expression, statement));
    case "rowsOrderedBy":
      return sqlLinked(expression, sqlRowsOrdered(expression, statement));
    case "rowsOfItemsAt":
      return sqlLinked(expression, sqlItemsOf(expression, statement));
  }
  const rows = statement.nameRows(expression.rows);
  if (expression.of === "rowsOfGroup") {
    const key = sql`grouped.${columnOf(expression.field)} AS ${statement.keyColumnOf(expression)}`;
    return sql`SELECT grouped.*, ${key} FROM ${rows} grouped`;
  }
  if (expression.of === "rowsWithin") {
    const { field, start, end } = expression;
    return sql`
      SELECT * FROM ${rows} compared
      WHERE compared.${columnOf(field)} >= ${start} AND compared.${columnOf(field)} < ${end}`;
  }
  if (expression.of === "rowsAtMost") {
    const { field, boundField } = expression;
    return sql`
      SELECT * FROM ${rows} compared
      WHERE compared.${columnOf(field)} <= compared.${columnOf(boundField)}`;
  }
  if (expression.of === "rowsLacking")
    return sql`SELECT * FROM ${rows} compared WHERE compared.${columnOf(expression.field)} IS NULL`;
  const { rowSchema, field, value } = expression;
  return sql`
    SELECT * FROM ${rows} compared
    WHERE compared.${columnOf(field)} = ${fieldValueOf(rowSchema, field, value)}`;
}

function dataOf(rowSchema: SchemaObject, kept: Record<string, SqliteValue>): ValueMap {
  const members = fieldNamesOf(rowSchema).flatMap((fieldName) => {
    const fieldValue = kept[columnNameOf(fieldName)];
    if (fieldValue === undefined || fieldValue === null) return [];
    return [[fieldName, valueKeptAs(rowSchema, fieldName, fieldValue)] as const];
  });
  return Object.fromEntries(members);
}

const rowOf = (rowSchema: SchemaObject, kept: Record<string, SqliteValue>): Row => ({
  source: kept[columnNameOf()] as Link<unknown>,
  data: dataOf(rowSchema, kept),
});

export class TablesBackend {
  readonly #connection: SqliteConnection;

  /** must: `connection` is that of the blobs whose objects the tables hold. */
  constructor(connection: SqliteConnection, database?: SqliteDatabase) {
    this.#connection = connection;
    connection.defineFunctionNamed(linkFunctionName, linkOfObject);
    attachDerivedDatabase(connection, "tables", database, [
      sql`
        CREATE TABLE IF NOT EXISTS tables.filled (
          definition TEXT PRIMARY KEY,
          blobCount INTEGER NOT NULL
        ) WITHOUT ROWID`,
    ]);
  }

  blobCountFilledOf(rowSchema: SchemaObject): number | undefined {
    return this.#blobCountFilledUnder(definitionOf(rowSchema));
  }

  blobCountFilledOfFunction(name: FunctionName, rowSchema: SchemaObject): number | undefined {
    return this.#blobCountFilledUnder(definitionOfFunction(name, rowSchema));
  }

  blobCountFilledOfLinks(): number | undefined {
    return this.#blobCountFilledUnder(linksOfBlobsDefinition);
  }

  blobCountFilledOfPlacedBlobs(): number | undefined {
    return this.#blobCountFilledUnder(placedBlobsDefinition);
  }

  linksAmongFirst(blobCount: number, skippedBlobCount: number): Link<unknown>[] {
    const blobs = this.#run(
      sql`SELECT link FROM (${firstBlobs(blobCount)}) ORDER BY place LIMIT -1 OFFSET ${skippedBlobCount}`,
    );
    return blobs.map(({ link }) => link as Link<unknown>);
  }

  /**
   * - must: `placedObjects` holds every object of `rowSchema` among the first `blobCount` blobs that is
   *   placed after those its table was found filled with.
   * - why: nothing is read before the write to tell what is lacking. An object is kept once however
   *   often it is placed, and the count only grows, so two that fill the same table leave it whole.
   */
  fill<F extends ValueMap>(
    rowSchema: SchemaObject<F>,
    placedObjects: Iterable<PlacedObject<F>>,
    blobCount: number,
  ): void {
    const placed = sqlPlacingEach(nameOf(rowSchema), rowSchema, placedObjects);
    runInTransactionOn(this.#connection, sqlFilling(definitionOf(rowSchema), blobCount, placed));
  }

  /**
   * must: `placedBlobs` holds the row of every blob among the first `blobCount` that is placed after those
   * the table was found filled with.
   */
  fillPlacedBlobs(placedBlobs: Iterable<PlacedObject<PlacedBlobData>>, blobCount: number): void {
    const placed = sqlPlacingEach(placedBlobsTable, placedBlobSchema, placedBlobs);
    runInTransactionOn(this.#connection, sqlFilling(placedBlobsDefinition, blobCount, placed));
  }

  /**
   * must: `givenRows` holds every row that the function of `name` gives of each blob among the first
   * `blobCount` that is placed after those its table was found filled with.
   */
  fillOfFunction<F extends ValueMap>(
    name: FunctionName,
    rowSchema: SchemaObject<F>,
    givenRows: Iterable<GivenRow<F>>,
    blobCount: number,
  ): void {
    const given = sqlGivingEach(name, rowSchema, givenRows);
    runInTransactionOn(this.#connection, sqlFilling(definitionOfFunction(name, rowSchema), blobCount, given));
  }

  /**
   * must: `linksByBlob` holds, for every blob among the first `blobCount` that is placed after those
   * the links were found filled with, the links it holds.
   */
  fillLinks(linksByBlob: ReadonlyMap<Link<unknown>, Iterable<Link<unknown>>>, blobCount: number): void {
    const kept = sqlKeepingLinks(linksByBlob);
    runInTransactionOn(this.#connection, sqlFilling(linksOfBlobsDefinition, blobCount, kept));
  }

  /** must: fill every table that `rows` read with the first `blobCount` blobs before. */
  rowsOf(rows: RowsExpression, blobCount: number): Row[] {
    return this.#run(Statement.sqlReading(rows, blobCount, sql`*`)).map((row) => rowOf(rows.rowSchema, row));
  }

  /** must: fill every table that `rows` read with the first `blobCount` blobs before. */
  rowCountOf(rows: RowsExpression, blobCount: number): number {
    const [counted] = this.#run(Statement.sqlReading(rows, blobCount, sql`count(*) AS rowCount`));
    return counted?.rowCount as number;
  }

  #blobCountFilledUnder(definition: Link<unknown>): number | undefined {
    const [filled] = this.#run(sql`SELECT blobCount FROM tables.filled WHERE definition = ${definition}`);
    return filled?.blobCount as number | undefined;
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.#connection, statement);
  }
}
