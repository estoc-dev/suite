import type { Closed, Collection } from "@estoc/collection";
import { MemoryQueryable } from "@estoc/memory-queryable";
import { Closure, type DataObject, type Link, type SchemaObject } from "@estoc/object";
import { isRowQuery, type Query, type RowQuery, roots } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { assert, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { TableQueryable } from "../src/index.ts";
import { tableOf } from "../src/node-tables.ts";
import { requireReadOfTables } from "../src/query-node.ts";
import { commitRandomRoots, functions, queryOfMembers, randomOf, randomQuery } from "./random-queries.ts";
import { noTable, rebuiltTableOfEach, updatedTableOfEachThatCan } from "./table-choices.ts";

vi.mock(import("../src/node-tables.ts"), { spy: true });

beforeEach(() => {
  vi.mocked(tableOf).mockReset();
});

const newStore = () => new Store(new BlobsBackend(memoryDatabase()));

const seedCount = 150;

// why: each row is read with its closure, so a query that gives more rows than this is passed over.
const mostRowsRead = 150;

type ClosureOfRow = readonly [row: Link<unknown>, closure: readonly Link<unknown>[]];

async function readRowClosures(rows: readonly DataObject[]): Promise<ClosureOfRow[]> {
  const closures: ClosureOfRow[] = [];
  for (const row of rows) closures.push([row.link, [...(await Closure.readFrom(row)).blobs.keys()].toSorted()]);
  return closures.toSorted(([one], [other]) => (one < other ? -1 : 1));
}

async function readResultLinks(rowsRead: Closed<Collection<DataObject>>) {
  const [rows, blobs] = [await rowsRead.readRoots(), await rowsRead.readBlobs()];
  return { closures: await readRowClosures([...rows]), blobs: Array.from(blobs, ({ link }) => link).toSorted() };
}

const rowsDeclaredOf = (query: Query): RowQuery<SchemaObject> => (isRowQuery(query) ? query : query.linkRows());

function isReadOfTables(rows: RowQuery<SchemaObject>): boolean {
  try {
    requireReadOfTables(rows);
    return true;
  } catch {
    return false;
  }
}

function describeRowsOfRandomQueries(): void {
  it("are those read in memory of the roots, each with the same closure, and hold the same blobs, of an early snapshot, of the latest, and of the early one again", async () => {
    let queriesRead = 0;
    for (let seed = 0; seed < seedCount; seed += 1) {
      const random = randomOf(seed);
      const store = newStore();
      const [early] = await commitRandomRoots(random, store);
      assert.exists(early);
      const rows = rowsDeclaredOf(randomQuery(random));
      const latest = await store.readHead();
      const inMemory = new MemoryQueryable(store, functions);
      if (!isReadOfTables(rows) || (await inMemory.readsOf(latest).bind(rows).readRootCount()) > mostRowsRead) continue;
      queriesRead += 1;
      const tables = new TableQueryable(store, memoryDatabase(), functions);
      for (const snapshot of [early, latest, early]) {
        const toldInMemory = await readResultLinks(inMemory.readsOf(snapshot).bind(rows));
        const bound = tables.readsOf(snapshot).bind(rows);
        expect(await readResultLinks(bound), `of seed ${seed}`).toEqual(toldInMemory);
        expect(await bound.readRootCount(), `of seed ${seed}`).toBe(toldInMemory.closures.length);
      }
    }
    expect(queriesRead).toBeGreaterThan(seedCount / 2);
  }, 120_000);
}

describe("the rows that tables give of queries made at random", () => {
  describeRowsOfRandomQueries();

  describe("where no query has a table of its rows", () => {
    beforeEach(() => {
      vi.mocked(tableOf).mockImplementation(noTable);
    });
    describeRowsOfRandomQueries();
  });

  describe("where each query that reads no group has a table of its rows that is rebuilt", () => {
    beforeEach(() => {
      vi.mocked(tableOf).mockImplementation(rebuiltTableOfEach);
    });
    describeRowsOfRandomQueries();
  });

  describe("where each query that reads no group has a table of its rows, which is not rebuilt where it need not be", () => {
    beforeEach(() => {
      vi.mocked(tableOf).mockImplementation(updatedTableOfEachThatCan);
    });
    describeRowsOfRandomQueries();
  });
});

describe("the rows that tables give of queries made at random of a closed collection", () => {
  it("are those read in memory of the rows that another query gives, and hold the same blobs", async () => {
    let queriesRead = 0;
    for (let seed = 0; seed < seedCount; seed += 1) {
      const random = randomOf(seed);
      const store = newStore();
      await commitRandomRoots(random, store);
      const inMemory = new MemoryQueryable(store, functions);
      const given = rowsDeclaredOf(randomQuery(random));
      const input = inMemory.readsOf(await store.readHead()).bind(given);
      const rows = rowsDeclaredOf(randomQuery(random, (each) => queryOfMembers(each, given)));
      const readInMemory = inMemory.readsOf(input).bind(rows);
      if (!isReadOfTables(rows) || (await input.readRootCount()) > mostRowsRead) continue;
      const rowCount = await readInMemory.readRootCount();
      if (rowCount === 0 || rowCount > mostRowsRead) continue;
      queriesRead += 1;
      const readOfTables = new TableQueryable(store, memoryDatabase(), functions).readsOf(input).bind(rows);
      expect(await readResultLinks(readOfTables), `of seed ${seed}`).toEqual(await readResultLinks(readInMemory));
      expect(await readOfTables.readRootCount(), `of seed ${seed}`).toBe(rowCount);
    }
    expect(queriesRead).toBeGreaterThan(seedCount / 4);
  }, 120_000);

  it("are those read of the snapshot that has its roots, where the store that the tables are of was not at them", async () => {
    let queriesRead = 0;
    for (let seed = 0; seed < seedCount; seed += 1) {
      const random = randomOf(seed);
      const store = newStore();
      await commitRandomRoots(random, store);
      const rows = rowsDeclaredOf(randomQuery(random));
      const queryable = new TableQueryable(store, memoryDatabase(), functions);
      const reads = queryable.readsOf(await store.readHead());
      if (!isReadOfTables(rows) || (await reads.bind(rows).readRootCount()) > mostRowsRead) continue;
      queriesRead += 1;
      const queryableOfNone = new TableQueryable(newStore(), memoryDatabase(), functions);
      const readOfRoots = queryableOfNone.readsOf(reads.bind(roots)).bind(rows);
      expect(await readResultLinks(readOfRoots), `of seed ${seed}`).toEqual(await readResultLinks(reads.bind(rows)));
    }
    expect(queriesRead).toBeGreaterThan(seedCount / 2);
  }, 120_000);
});
