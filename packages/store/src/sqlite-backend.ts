import type { Link } from "@estoc/object";

export type FieldValue = number | string | Uint8Array;

export type SqliteValue = FieldValue | null;

export interface SqliteConnection {
  /** must: leave the statement holding no read lock on a file when returning, as the caller goes through the rows after. */
  run(statement: string, values: readonly SqliteValue[]): Record<string, SqliteValue>[];
  readonly isInTransaction: boolean;
  close(): void;
}

export interface SqliteDatabases {
  /**
   * - must: give a connection that nothing else runs a statement on, since the backend takes the
   *   statements of a transaction to run with none between them.
   * - must: open the main database on the file of what is kept and not on the blobs, which may be
   *   read only and would leave the connection nothing it can write.
   */
  open(): SqliteConnection;
  readonly blobsName: string;
  readonly isBlobsReadOnly: boolean;
}

class Sql {
  readonly text: string;
  readonly values: readonly SqliteValue[];

  constructor(text: string, values: readonly SqliteValue[]) {
    this.text = text;
    this.values = values;
  }
}

function sql(texts: TemplateStringsArray, ...parts: readonly (Sql | SqliteValue)[]): Sql {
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

const verbatim = (text: string): Sql => new Sql(text, []);

const joined = (pieces: readonly Sql[], separator: string): Sql =>
  new Sql(
    pieces.map(({ text }) => text).join(separator),
    pieces.flatMap(({ values }) => values),
  );

export interface Steps {
  readonly inputs: MemberQuery;
  readonly mapping: Link<unknown>;
}

export interface OutcomeRowsQuery {
  readonly of: "outcomeRows";
  readonly steps: Steps;
}

export interface RowsWhereQuery {
  readonly of: "rowsWhere";
  readonly rows: RowsQuery;
  readonly field: string;
  readonly value: FieldValue;
}

export interface RowsUnionQuery {
  readonly of: "rowsUnion";
  readonly rows: readonly RowsQuery[];
}

export type RowsQuery = OutcomeRowsQuery | RowsWhereQuery | RowsUnionQuery;

export interface ResultsQuery {
  readonly of: "results";
  readonly rows: RowsQuery;
}

export type BlobsQuery =
  | { readonly of: "blobs"; readonly blobCount: number }
  | { readonly of: "listed"; readonly links: ReadonlySet<Link<unknown>> };

export type MemberQuery =
  | BlobsQuery
  | RowsQuery
  | ResultsQuery
  | { readonly of: "linksAt"; readonly rows: RowsQuery; readonly field: string };

export interface RowOrder {
  readonly rows: RowsQuery;
  readonly by: readonly string[];
}

export interface Stretch {
  readonly start: number;
  readonly count: number;
}

// why: no blob is deleted, so the first `blobCount` by rowid stay the same whatever is put after them.
const firstBlobs = (blobCount: number): Sql =>
  sql`SELECT link, rowid AS place FROM store.blobs ORDER BY rowid LIMIT ${blobCount}`;

const givenBy = ({ inputs }: Steps, at: number, given: Sql): Sql => sql`
  SELECT ${given}, ${at} AS steps, input.place AS inputPlace
  FROM (${membersOf(inputs)}) input`;

const rowsGivenBy = (steps: Steps, at: number, column: "row" | "success"): Sql => sql`
  ${givenBy(steps, at, verbatim(`given.${column} AS link, given.position AS position`))}
  JOIN outcome_rows given ON given.mapping = ${steps.mapping} AND given.input = input.link`;

const failuresGivenBy = (steps: Steps, at: number): Sql => sql`
  ${givenBy(steps, at, verbatim("outcome.failure AS link, 0 AS position"))}
  JOIN outcomes outcome ON outcome.mapping = ${steps.mapping} AND outcome.input = input.link
  WHERE outcome.failure IS NOT NULL`;

const firstAmong = (given: readonly Sql[], order: string): Sql => sql`
  SELECT link, min(givenPlace) AS place
  FROM (
    SELECT link, row_number() OVER (ORDER BY ${verbatim(order)}) AS givenPlace
    FROM (${joined(given, " UNION ALL ")})
  )
  GROUP BY link`;

const firstGivenAmong = (given: readonly Sql[]): Sql => firstAmong(given, "steps, inputPlace, position");

function stepsOf(query: RowsQuery): readonly Steps[] {
  switch (query.of) {
    case "outcomeRows":
      return [query.steps];
    case "rowsWhere":
      return stepsOf(query.rows);
    case "rowsUnion":
      return query.rows.flatMap(stepsOf);
  }
}

const rowLink = verbatim("row.link");

const valueHeldUnder = (row: Sql, field: string): Sql =>
  sql`(SELECT held.value FROM row_values held WHERE held.row = ${row} AND held.field = ${field})`;

function membersOf(query: MemberQuery): Sql {
  switch (query.of) {
    case "blobs":
      return firstBlobs(query.blobCount);
    case "listed":
      return sql`SELECT value AS link, key AS place FROM json_each(${JSON.stringify([...query.links])})`;
    case "outcomeRows":
      return firstGivenAmong([rowsGivenBy(query.steps, 0, "row")]);
    case "rowsWhere":
      return sql`
        SELECT row.link AS link, row.place AS place
        FROM (${membersOf(query.rows)}) row
        WHERE ${valueHeldUnder(rowLink, query.field)} = ${query.value}`;
    case "rowsUnion":
      return firstAmong(
        query.rows.map((rows, at) => sql`SELECT link, ${at} AS branch, place AS branchPlace FROM (${membersOf(rows)})`),
        "branch, branchPlace",
      );
    case "results":
      return firstGivenAmong(
        stepsOf(query.rows).flatMap((steps, at) => [rowsGivenBy(steps, at, "success"), failuresGivenBy(steps, at)]),
      );
    case "linksAt":
      return sql`
        SELECT held.value AS link, min(row.place) AS place
        FROM (${membersOf(query.rows)}) row
        JOIN row_values held ON held.row = row.link AND held.field = ${query.field}
        GROUP BY held.value`;
  }
}

const stretchOf = (stretch: Stretch | undefined): Sql =>
  stretch === undefined ? verbatim("") : sql`LIMIT ${stretch.count} OFFSET ${stretch.start}`;

function membersInOrder({ rows, by }: RowOrder): Sql {
  // why: rows that hold the same under every field of `by` go by their links, so no two are at one place.
  const order = joined([...by.map((field) => valueHeldUnder(rowLink, field)), rowLink], ", ");
  return sql`
    SELECT row.link AS link, row_number() OVER (ORDER BY ${order}) AS place
    FROM (${membersOf(rows)}) row`;
}

export interface KeptObject {
  readonly link: Link<unknown>;
  readonly bytes: Uint8Array;
}

export interface KeptRow {
  readonly row: Link<unknown>;
  readonly success: Link<unknown>;
  readonly valuesByField: ReadonlyMap<string, FieldValue>;
}

export type KeptOutcome = { readonly rows: readonly KeptRow[] } | { readonly failure: Link<unknown> };

type Run = (statement: Sql) => Record<string, SqliteValue>[];

/** must: call it within the work it is given to; what it writes after is in no transaction. */
export class Transaction {
  readonly #run: Run;

  constructor(run: Run) {
    this.#run = run;
  }

  async keptObjectAt(link: Link<unknown>): Promise<Uint8Array | undefined> {
    const [object] = this.#run(sql`SELECT bytes FROM objects WHERE link = ${link}`);
    return object?.bytes as Uint8Array | undefined;
  }

  async linksOf(query: MemberQuery, stretch?: Stretch): Promise<Link<unknown>[]> {
    const members = this.#run(sql`SELECT link FROM (${membersOf(query)}) ORDER BY place ${stretchOf(stretch)}`);
    return members.map(({ link }) => link as Link<unknown>);
  }

  async countOf(query: MemberQuery): Promise<number> {
    const [counted] = this.#run(sql`SELECT count(*) AS memberCount FROM (${membersOf(query)})`);
    return counted?.memberCount as number;
  }

  async objectsOf(query: RowsQuery | ResultsQuery): Promise<KeptObject[]> {
    return this.#objectsAmong(membersOf(query));
  }

  async rowsInOrder(order: RowOrder, stretch?: Stretch): Promise<KeptObject[]> {
    return this.#objectsAmong(membersInOrder(order), stretch);
  }

  async inputsLackingOutcome({ inputs, mapping }: Steps): Promise<Link<unknown>[]> {
    const lacking = this.#run(sql`
      SELECT input.link
      FROM (${membersOf(inputs)}) input
      WHERE NOT EXISTS (
        SELECT 1 FROM outcomes outcome WHERE outcome.mapping = ${mapping} AND outcome.input = input.link
      )
      ORDER BY input.place`);
    return lacking.map(({ link }) => link as Link<unknown>);
  }

  /**
   * must: `objects` holds each row and result of `outcome` with the blobs of its schema, so that
   * the closure of each is whole between the two files.
   */
  async keep(
    mapping: Link<unknown>,
    input: Link<unknown>,
    outcome: KeptOutcome,
    objects: ReadonlyMap<Link<unknown>, Uint8Array>,
  ): Promise<void> {
    const failure = "failure" in outcome ? outcome.failure : null;
    const rows = "rows" in outcome ? outcome.rows : [];
    this.#run(sql`DELETE FROM outcome_rows WHERE mapping = ${mapping} AND input = ${input}`);
    this.#insertObjects(objects);
    this.#run(sql`INSERT OR REPLACE INTO outcomes VALUES (${mapping}, ${input}, ${failure})`);
    for (const [position, { row, success, valuesByField }] of rows.entries()) {
      this.#run(sql`INSERT INTO outcome_rows VALUES (${mapping}, ${input}, ${position}, ${row}, ${success})`);
      for (const [field, value] of valuesByField)
        this.#run(sql`INSERT OR REPLACE INTO row_values VALUES (${row}, ${field}, ${value})`);
    }
  }

  /**
   * must: `objects` holds the blobs of the schema of each, and what each links to besides is kept
   * already or is a blob of the store.
   */
  async keepObjects(objects: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<void> {
    this.#insertObjects(objects);
  }

  #insertObjects(objects: ReadonlyMap<Link<unknown>, Uint8Array>): void {
    for (const [link, bytes] of objects) this.#run(sql`INSERT OR IGNORE INTO objects VALUES (${link}, ${bytes})`);
  }

  #objectsAmong(members: Sql, stretch?: Stretch): KeptObject[] {
    const objects = this.#run(sql`
      SELECT member.link, object.bytes
      FROM (${members}) member
      LEFT JOIN objects object ON object.link = member.link
      ORDER BY member.place
      ${stretchOf(stretch)}`);
    return objects.map(({ link, bytes }) => {
      if (bytes === null) throw new Error(`an outcome kept gives ${link}, and no bytes are kept for it`);
      return { link: link as Link<unknown>, bytes: bytes as Uint8Array };
    });
  }
}

/**
 * - why: the bytes of a blob are kept as given and not hashed here; the store hashes what it reads
 *   back, so a file that was damaged makes reading fail.
 * - must: what puts blobs in the file without a store, as what copies one file to another does, is
 *   trusted with the Records among them.
 * - must: join stores by writing bundles from one to another, not by copying their files; a file
 *   copied while it is open, as by a tool that syncs a folder, can come out damaged.
 * - why: what is kept is not tied to one file of blobs; what a mapping gives of a blob depends on the
 *   blob and its closure alone, so several backends may keep to the same file.
 * - must: a store takes an outcome kept here as what the mapping gave, with nothing to check it
 *   against, so the file of what is kept is trusted as that of the blobs is.
 * - must: nothing in the file of what is kept says which code gave it. Where a mapping comes to give
 *   something else under the same definition, as after a change to what the package does with a blob
 *   or to a function given under a name, or where the package comes to keep an outcome otherwise,
 *   delete the file while nothing has it open; a store reads again what it finds no outcome for.
 * - must: neither file is encrypted. The blobs hold Secrets, and the rows kept may hold what was
 *   taken out of them, so put both where only their user can read them.
 */
export class SqliteBackend {
  readonly #connection: SqliteConnection;
  readonly #transaction = new Transaction((statement) => this.#run(statement));
  #earlierTurns: Promise<void> = Promise.resolve();

  constructor(databases: SqliteDatabases) {
    this.#connection = databases.open();
    try {
      this.#run(sql`PRAGMA busy_timeout = 10000`);
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS outcomes (
          mapping TEXT NOT NULL,
          input TEXT NOT NULL,
          failure TEXT,
          PRIMARY KEY (mapping, input)
        ) WITHOUT ROWID`);
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS outcome_rows (
          mapping TEXT NOT NULL,
          input TEXT NOT NULL,
          position INTEGER NOT NULL,
          row TEXT NOT NULL,
          success TEXT NOT NULL,
          PRIMARY KEY (mapping, input, position)
        ) WITHOUT ROWID`);
      this.#run(sql`CREATE TABLE IF NOT EXISTS objects (link TEXT PRIMARY KEY, bytes BLOB NOT NULL) WITHOUT ROWID`);
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS row_values (
          row TEXT NOT NULL,
          field TEXT NOT NULL,
          value NOT NULL,
          PRIMARY KEY (row, field)
        ) WITHOUT ROWID`);
      this.#run(sql`ATTACH DATABASE ${databases.blobsName} AS store`);
      if (databases.isBlobsReadOnly) {
        // why: SQLite reads a file at the first statement, so one without the blobs table is refused here and not at the first read.
        this.#run(sql`SELECT link, bytes FROM store.blobs LIMIT 0`);
      } else {
        // why: FULL, the default, leaves the journal's removal unsynced, so a write followed closely by a power loss can be rolled back.
        this.#run(sql`PRAGMA store.synchronous = EXTRA`);
        this.#run(sql`CREATE TABLE IF NOT EXISTS store.blobs (link TEXT PRIMARY KEY, bytes BLOB NOT NULL)`);
      }
    } catch (error) {
      this.#connection.close();
      throw error;
    }
  }

  async get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    const [blob] = this.#run(sql`SELECT bytes FROM store.blobs WHERE link = ${link}`);
    return blob?.bytes as Uint8Array | undefined;
  }

  async has(link: Link<unknown>): Promise<boolean> {
    return this.#run(sql`SELECT 1 FROM store.blobs WHERE link = ${link}`).length > 0;
  }

  async hasAmong(link: Link<unknown>, blobs: BlobsQuery): Promise<boolean> {
    return this.#run(sql`SELECT 1 FROM (${membersOf(blobs)}) WHERE link = ${link}`).length > 0;
  }

  /**
   * must: give each blob after the blobs it links to, but for those the file holds already. A
   * snapshot takes the blobs listed up to a blob to hold its closure, and nothing here checks that
   * they do.
   */
  put(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<number> {
    return this.#inTransaction(sql`BEGIN`, async () => {
      for (const [link, bytes] of blobs) this.#run(sql`INSERT OR IGNORE INTO store.blobs VALUES (${link}, ${bytes})`);
      // why: counted in the transaction that puts them, so the count is of the blobs held once these
      // were put, with none that another connection put since, and a count that fails leaves none put.
      return this.#blobCount();
    });
  }

  async blobCount(): Promise<number> {
    return this.#blobCount();
  }

  /**
   * - why: IMMEDIATE, since a transaction that reads before it writes is refused the write where
   *   another connection wrote between the two.
   * - must: `work` waits for no other call of `transact` or `put` on this backend, each of which
   *   waits for those called before it to end.
   * - must: where another connection has the files open, `work` ends before that one gives up
   *   waiting, since it commits no write to them while `work` runs.
   */
  transact<T>(work: (transaction: Transaction) => Promise<T>): Promise<T> {
    return this.#inTransaction(sql`BEGIN IMMEDIATE`, () => work(this.#transaction));
  }

  close(): void {
    this.#connection.close();
  }

  #run({ text, values }: Sql): Record<string, SqliteValue>[] {
    return this.#connection.run(text, values);
  }

  #blobCount(): number {
    const [counted] = this.#run(sql`SELECT count(*) AS blobCount FROM store.blobs`);
    return counted?.blobCount as number;
  }

  #inTransaction<T>(begin: Sql, write: () => Promise<T>): Promise<T> {
    return this.#inTurn(async () => {
      this.#run(begin);
      try {
        const written = await write();
        this.#run(sql`COMMIT`);
        return written;
      } catch (error) {
        // why: SQLite rolls back by itself on some errors, such as a full disk.
        if (this.#connection.isInTransaction) this.#run(sql`ROLLBACK`);
        throw error;
      }
    });
  }

  /** why: a transaction stays open while its work waits, and SQLite begins no other on the connection meanwhile. */
  #inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#earlierTurns.then(work);
    this.#earlierTurns = turn.then(
      () => {},
      () => {},
    );
    return turn;
  }
}
