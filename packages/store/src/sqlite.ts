import { isLink, type Link } from "@estoc/object";

export type SqliteValue = number | string | Uint8Array | null;

export function readNumber(value: unknown): number {
  if (typeof value !== "number") throw new Error(`${typeof value} is no number`);
  return value;
}

export function readText(value: unknown): string {
  if (typeof value !== "string") throw new Error(`${typeof value} is no text`);
  return value;
}

export function readBytes(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new Error(`${typeof value} is no bytes`);
  return value;
}

export function readLink(value: unknown): Link<unknown> {
  if (!isLink(value)) throw new Error(`${typeof value} is no link`);
  return value;
}

export interface SqliteConnection {
  /** must: leave the statement holding no read lock on a file when returning, as the caller goes through the rows after. */
  run(statement: string, values: readonly SqliteValue[]): Record<string, SqliteValue>[];
  /**
   * - must: attach under `schemaName` no file but the one that `database.open()` opens, and refuse a
   *   `database` whose file this connection would look for elsewhere than `open()` does.
   * - must: where `database` opens one in memory, attach a database in memory that nothing else reads.
   */
  attach(schemaName: string, database: SqliteDatabase): void;
  defineFunctionNamed(name: string, resultOf: (values: readonly SqliteValue[]) => SqliteValue): void;
  readonly isInTransaction: boolean;
  close(): void;
}

export interface SqliteDatabase {
  /**
   * must: give a connection whose main database this is, and that nothing else runs a statement on,
   * since the backends take the statements of a transaction to run with none between them.
   */
  open(): SqliteConnection;
}

export class Sql {
  readonly text: string;
  readonly values: readonly SqliteValue[];

  constructor(text: string, values: readonly SqliteValue[]) {
    this.text = text;
    this.values = values;
  }
}

export function sql(texts: TemplateStringsArray, ...parts: readonly (Sql | SqliteValue)[]): Sql {
  const holes = parts.map((part) => (part instanceof Sql ? part.text : "?"));
  const values = parts.flatMap((part) => (part instanceof Sql ? part.values : [part]));
  return new Sql(String.raw({ raw: texts }, ...holes), values);
}

export const verbatim = (text: string): Sql => new Sql(text, []);

export const joined = (pieces: readonly Sql[], separator: string): Sql =>
  new Sql(
    pieces.map(({ text }) => text).join(separator),
    pieces.flatMap(({ values }) => values),
  );

export const runOn = (connection: SqliteConnection, { text, values }: Sql): Record<string, SqliteValue>[] =>
  connection.run(text, values);

export function runInTransactionOn(
  connection: SqliteConnection,
  statements: Iterable<Sql>,
): Record<string, SqliteValue>[] {
  runOn(connection, sql`BEGIN`);
  try {
    let rowsOfLast: Record<string, SqliteValue>[] = [];
    for (const statement of statements) rowsOfLast = runOn(connection, statement);
    runOn(connection, sql`COMMIT`);
    return rowsOfLast;
  } catch (error) {
    // why: SQLite rolls back by itself on some errors, such as a full disk.
    if (connection.isInTransaction) runOn(connection, sql`ROLLBACK`);
    throw error;
  }
}

export const quoted = (name: string): Sql => verbatim(`"${name.replaceAll('"', '""')}"`);

function requireCount(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${value} is no count`);
}

export class Stretch {
  // why: a copy of the stretch has neither, so what is written into a statement is what was checked here.
  readonly #start: number;
  readonly #count: number;

  constructor(start: number, count: number) {
    requireCount(start);
    requireCount(count);
    this.#start = start;
    this.#count = count;
  }

  limit(): Sql {
    return sql`LIMIT ${this.#count} OFFSET ${this.#start}`;
  }
}

export function limitOf(stretch: Stretch | undefined): Sql {
  return stretch === undefined ? verbatim("") : stretch.limit();
}

/**
 * why: what was worked out of one main database is not what is worked out of another, and nothing in a derived
 * database would tell which it was worked out of. So the main database holds a mark that no other holds, and the
 * derived one keeps the mark of the first that it is attached beside.
 */
function requireDerivedOfMain(connection: SqliteConnection, schemaName: string): void {
  const derived = quoted(schemaName);
  const sqlMakingMarkIn = (schema: Sql) =>
    sql`CREATE TABLE IF NOT EXISTS ${schema}.mark (id INTEGER PRIMARY KEY CHECK (id = 0), mark TEXT NOT NULL)`;
  runOn(connection, sqlMakingMarkIn(verbatim("main")));
  runOn(connection, sql`INSERT OR IGNORE INTO main.mark VALUES (0, lower(hex(randomblob(16))))`);
  runOn(connection, sqlMakingMarkIn(derived));
  runOn(connection, sql`INSERT OR IGNORE INTO ${derived}.mark SELECT id, mark FROM main.mark`);
  const [markOfBoth] = runOn(connection, sql`SELECT 1 FROM main.mark JOIN ${derived}.mark USING (id, mark)`);
  if (markOfBoth === undefined)
    throw new Error(`the database attached as ${schemaName} was derived of another database than this one`);
}

/**
 * must: what `database` comes to hold is worked out of what else the connection reads, and is worked out
 * again where it is lost, since its last commits may be lost with the power.
 */
export function attachDerivedDatabase(
  connection: SqliteConnection,
  schemaName: string,
  database: SqliteDatabase,
  tables: readonly Sql[],
): void {
  connection.attach(schemaName, database);
  try {
    // why: in a log the commits are synced as SQLite copies the log into the file, and not one by one.
    const [journal] = runOn(connection, sql`PRAGMA ${quoted(schemaName)}.journal_mode = WAL`);
    // why: with a journal and not a log, SQLite that syncs less may leave the file damaged once the power
    // is lost, and a damaged file may fail to open, with nothing read again.
    if (journal?.journal_mode === "wal") runOn(connection, sql`PRAGMA ${quoted(schemaName)}.synchronous = NORMAL`);
    requireDerivedOfMain(connection, schemaName);
    for (const table of tables) runOn(connection, table);
  } catch (error) {
    // why: the connection stays open with what else it reads, so the database is detached for one to be attached once it is mended.
    runOn(connection, sql`DETACH DATABASE ${schemaName}`);
    throw error;
  }
}
