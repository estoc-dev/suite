import {
  decodeObjectAt,
  type EncodedObject,
  encodeObject,
  type Link,
  readBlob,
  readObjectFitting,
  type SchemaObject,
  type ValueMap,
} from "@estoc/object";
import {
  BlobWithClosure,
  FunctionTable,
  type NamedFunction,
  type PlacedBlobData,
  placedBlobOf,
  type Queryable,
  type Rows,
  type RowsExpression,
  type SnapshotReads,
} from "@estoc/query";
import { linksIn, type Snapshot, type SqliteStore, type Store } from "@estoc/store";
import type { SqliteDatabase } from "@estoc/store/sqlite";
import {
  readsLinksOfBlobs,
  readsPlacedBlobs,
  requireReadOfTables,
  rowsOfFunctionsReadBy,
  schemasOfTablesReadBy,
} from "./expression.ts";
import type { GivenRow, PlacedObject } from "./filled-tables.ts";
import { TablesBackend } from "./tables-backend.ts";

/**
 * why: a blob that the function throws on gives no rows, and the others are read, since anyone can
 * send a blob that a function fails on.
 */
async function rowsGivenOf<F extends ValueMap>(
  namedFunction: NamedFunction<F>,
  blob: BlobWithClosure,
): Promise<EncodedObject<F>[]> {
  const rows: EncodedObject<F>[] = [];
  try {
    for await (const row of namedFunction.rowsOfBlob(blob)) rows.push(row);
  } catch {
    return [];
  }
  return rows;
}

/**
 * - why: given its store and makes none, since a snapshot is of one store, and what else queries the same
 *   blobs is built on that store to read the same snapshot.
 * - why: a table is made and filled as it is read, up to the snapshot read, so a write to the store
 *   does nothing here, and no table is set up before it is read.
 * - must: give `database` a file of its own that no queryable of another store fills, since a row says
 *   which blob of its store it came of.
 * - must: which objects a table holds, where each is placed and how far the table is filled are taken
 *   from the file and checked against nothing, so the file of the tables is trusted as that of the blobs is.
 * - must: nothing in the file says which code filled it. Where the package comes to keep a table
 *   otherwise under the same definition, delete the file while nothing has it open; a table that is
 *   not found there is filled again.
 * - must: the file is not encrypted, and the rows hold what Secrets hold, so put it where only its
 *   user can read it.
 */
export class TableQueryable implements Queryable {
  readonly store: Store;
  readonly #functions: FunctionTable;
  readonly #backend: TablesBackend;

  constructor(store: SqliteStore, functions: FunctionTable = new FunctionTable([]), database?: SqliteDatabase) {
    this.store = store;
    this.#functions = functions;
    this.#backend = new TablesBackend(store.connection, database);
  }

  readsAt(snapshot: Snapshot): SnapshotReads {
    if (!snapshot.isOf(this.store))
      throw new Error("the snapshot is of another store than the one this queryable reads");
    const { blobCount } = snapshot;
    return {
      rowsOf: (rows) => this.#rowsAmongFirst(blobCount, rows),
      rowCountOf: (rows) => this.#rowCountAmongFirst(blobCount, rows),
    };
  }

  async #rowsAmongFirst<F extends ValueMap>(blobCount: number, { expression }: Rows<F>): Promise<EncodedObject<F>[]> {
    const { rowSchema } = expression;
    requireReadOfTables(expression);
    await this.#fillFor(blobCount, expression);
    return this.#backend
      .rowsOf(expression, blobCount)
      .map(({ source, data }) =>
        decodeObjectAt(source, encodeObject(rowSchema, rowSchema.validate(data)).bytes, rowSchema),
      );
  }

  async #rowCountAmongFirst<F extends ValueMap>(blobCount: number, { expression }: Rows<F>): Promise<number> {
    requireReadOfTables(expression);
    await this.#fillFor(blobCount, expression);
    return this.#backend.rowCountOf(expression, blobCount);
  }

  async #fillFor(blobCount: number, expression: RowsExpression): Promise<void> {
    const functions = rowsOfFunctionsReadBy(expression).map(({ name, rowSchema }) =>
      this.#functions.functionNamed(name, rowSchema),
    );
    for (const rowSchema of schemasOfTablesReadBy(expression)) await this.#fill(rowSchema, blobCount);
    for (const namedFunction of functions) await this.#fillOfFunction(namedFunction, blobCount);
    if (readsLinksOfBlobs(expression)) await this.#fillLinks(blobCount);
    if (readsPlacedBlobs(expression)) await this.#fillPlacedBlobs(blobCount);
  }

  async #fillOfFunction<F extends ValueMap>(namedFunction: NamedFunction<F>, blobCount: number): Promise<void> {
    const filledBlobCount = this.#backend.blobCountFilledOfFunction(namedFunction.name, namedFunction.rows);
    if (filledBlobCount !== undefined && filledBlobCount >= blobCount) return;
    const skippedBlobCount = filledBlobCount ?? 0;
    const givenRows: GivenRow<F>[] = [];
    for (const [at, link] of this.#backend.linksAmongFirst(blobCount, skippedBlobCount).entries()) {
      const place = skippedBlobCount + at + 1;
      for (const row of await rowsGivenOf(namedFunction, await BlobWithClosure.readFrom(this.store, link)))
        givenRows.push({ input: link, row, place });
    }
    this.#backend.fillOfFunction(namedFunction.name, namedFunction.rows, givenRows, blobCount);
  }

  async #fillLinks(blobCount: number): Promise<void> {
    const filledBlobCount = this.#backend.blobCountFilledOfLinks();
    if (filledBlobCount !== undefined && filledBlobCount >= blobCount) return;
    const linksByBlob = new Map<Link<unknown>, Iterable<Link<unknown>>>();
    for (const link of this.#backend.linksAmongFirst(blobCount, filledBlobCount ?? 0))
      linksByBlob.set(link, linksIn(link, await readBlob(this.store, link)));
    this.#backend.fillLinks(linksByBlob, blobCount);
  }

  async #fillPlacedBlobs(blobCount: number): Promise<void> {
    const filledBlobCount = this.#backend.blobCountFilledOfPlacedBlobs();
    if (filledBlobCount !== undefined && filledBlobCount >= blobCount) return;
    const skippedBlobCount = filledBlobCount ?? 0;
    const placedBlobs: PlacedObject<PlacedBlobData>[] = [];
    for (const [at, link] of this.#backend.linksAmongFirst(blobCount, skippedBlobCount).entries()) {
      const place = skippedBlobCount + at + 1;
      placedBlobs.push({ object: placedBlobOf(link, place, await readBlob(this.store, link)), place });
    }
    this.#backend.fillPlacedBlobs(placedBlobs, blobCount);
  }

  async #fill<F extends ValueMap>(rowSchema: SchemaObject<F>, blobCount: number): Promise<void> {
    const filledBlobCount = this.#backend.blobCountFilledOf(rowSchema);
    if (filledBlobCount !== undefined && filledBlobCount >= blobCount) return;
    const skippedBlobCount = filledBlobCount ?? 0;
    const placedObjects: PlacedObject<F>[] = [];
    for (const [at, link] of this.#backend.linksAmongFirst(blobCount, skippedBlobCount).entries()) {
      const object = await readObjectFitting(this.store, link, rowSchema);
      if (object !== undefined) placedObjects.push({ object, place: skippedBlobCount + at + 1 });
    }
    this.#backend.fill(rowSchema, placedObjects, blobCount);
  }
}
