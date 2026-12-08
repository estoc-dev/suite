export type SqliteValue = number | string | Uint8Array | null;

export interface SqliteConnection {
  /** must: leave the statement holding no read lock on a file when returning, as the caller goes through the rows after. */
  run(statement: string, values: readonly SqliteValue[]): Record<string, SqliteValue>[];
  /**
   * - must: attach under `schemaName` no file but the one that `database.open()` opens, and refuse a
   *   `database` whose file this connection would look for elsewhere than `open()` does.
   * - must: where `database` opens one in memory, or none is given, attach a database in memory that nothing
   *   else reads.
   */
  attach(schemaName: string, database?: SqliteDatabase): void;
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
  const values: SqliteValue[] = [];
  const text = texts.reduce((before, after, at) => {
    const part = parts[at - 1] as Sql | SqliteValue;
    if (part instanceof Sql) {
      values.push(...part.values);
      return `${before}${part.text}${after}`;
    }
    values.push(part);
    return `${before}?${after}`;
  });
  return new Sql(text, values);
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
