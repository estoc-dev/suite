export type SqliteValue = number | string | Uint8Array | null;

export interface SqliteConnection {
  /** must: leave the statement holding no read lock on a file when returning, as the caller goes through the rows after. */
  run(statement: string, values: readonly SqliteValue[]): Record<string, SqliteValue>[];
  readonly isInTransaction: boolean;
  close(): void;
}

export interface SqliteDatabases {
  /**
   * - must: give a connection that nothing else runs a statement on, since the backends take the
   *   statements of a transaction to run with none between them.
   * - must: open the main database on the file of what is kept and not on the blobs, which may be
   *   read only and would leave the connection nothing it can write.
   */
  open(): SqliteConnection;
  readonly blobsName: string;
  readonly isBlobsReadOnly: boolean;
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

export function inTransactionOn<T>(connection: SqliteConnection, write: () => T): T {
  runOn(connection, sql`BEGIN`);
  try {
    const written = write();
    runOn(connection, sql`COMMIT`);
    return written;
  } catch (error) {
    // why: SQLite rolls back by itself on some errors, such as a full disk.
    if (connection.isInTransaction) runOn(connection, sql`ROLLBACK`);
    throw error;
  }
}
