import { type EncodedObject, encodeObject, LinkValue, type ValueMap } from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import type { SqliteDatabase } from "@estoc/store/sqlite";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  ascending,
  type Collection,
  CollectionQueryable,
  failureSchema,
  heldBlobs,
  type Source,
  Stretch,
  successSchema,
  type UniformCollection,
} from "../src/index.ts";
import { functionGiving, functionOverObjects, functionsMade, heldLinksIn, indexOverObjects } from "./objects.ts";

const place = schema("Place", { city: string() });
const fields = { name: string(), count: integer(), home: link() };
const shop = schema("Shop", fields);
const shopRow = schema("Shop Row", fields);
const cityRow = schema("City Row", { city: string() });
const schemas = [place, shop].flatMap(({ blobs }) => blobs);

const shopRowsAmong = (collection: Collection) =>
  collection
    .rowsOf(shop)
    .rowsTaking(shopRow)
    .field("name", "name")
    .field("count", "count")
    .field("home", "home")
    .rows();
const cityRowsAmong = (collection: Collection) =>
  collection.rowsOf(place).rowsTaking(cityRow).field("city", "city").rows();
const shopRows = shopRowsAmong(heldBlobs);
const places = heldBlobs.rowsOf(place);
const cityOfShop = (entries: ReturnType<typeof shopRows.rowsJoinedAt<"home", typeof places>>) =>
  entries.rowsTaking(cityRow).fieldAt("city", "right", "city").rows();

const lisbon = encodeObject(place, { city: "Lisbon" });
const porto = encodeObject(place, { city: "Porto" });
const shopNamed = (name: string, count: number, home: EncodedObject) =>
  encodeObject(shop, { name, count, home: new LinkValue(home.link) });
const [open, shut, late] = [shopNamed("open", 2, lisbon), shopNamed("shut", 3, porto), shopNamed("late", 2, porto)];

const batchOf = (...objects: readonly EncodedObject[]) => ({
  roots: objects.map(({ link }) => link),
  blobs: [...objects.map(({ bytes }) => bytes), lisbon.bytes, porto.bytes, ...schemas],
});

async function queryableHolding(...objects: readonly EncodedObject[]): Promise<CollectionQueryable> {
  const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
  await queryable.store.commit(batchOf(...objects));
  return queryable;
}

const namesOf = async (source: Source, rows: UniformCollection<{ readonly name: string }>) =>
  (await source.rowsOf(rows)).map(({ data }) => data.name).sort();

const citiesOf = async (source: Source, rows: UniformCollection<{ readonly city: string }>) =>
  (await source.rowsOf(rows)).map(({ data }) => data.city).sort();

describe("the source at a snapshot of a store", () => {
  it("gives no row of what was written since, which the source at a later snapshot gives", async () => {
    const queryable = await queryableHolding(open);
    const earlier = queryable.sourceAt(await queryable.store.snapshot());
    expect(await namesOf(earlier, shopRows)).toEqual(["open"]);
    await queryable.store.commit(batchOf(late));
    expect(await namesOf(earlier, shopRows)).toEqual(["open"]);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), shopRows)).toEqual(["late", "open"]);
    expect(await namesOf(earlier, shopRows)).toEqual(["open"]);
  });

  it("gives the rows of an earlier snapshot after those of a later one were read", async () => {
    const queryable = await queryableHolding(open);
    const earlier = queryable.sourceAt(await queryable.store.snapshot());
    await queryable.store.commit(batchOf(shut, late));
    const later = queryable.sourceAt(await queryable.store.snapshot());
    const cities = cityOfShop(shopRows.rowsJoinedAt("home", places));
    expect(await namesOf(later, shopRows)).toEqual(["late", "open", "shut"]);
    expect(await citiesOf(later, cities)).toEqual(["Lisbon", "Porto"]);
    expect(await namesOf(earlier, shopRows)).toEqual(["open"]);
    expect(await citiesOf(earlier, cities)).toEqual(["Lisbon"]);
    expect(await citiesOf(earlier, shopRows.linksAt("home").rowsOf(place))).toEqual(["Lisbon"]);
    expect(await namesOf(later, shopRows)).toEqual(["late", "open", "shut"]);
  });

  it("gives rows in the order of the fields named", async () => {
    const queryable = await queryableHolding(open, shut, late);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    const names = (await snapshot.rowsInOrderOf(shopRows.orderedBy(ascending("count"), ascending("name")))).map(
      ({ data }) => data.name,
    );
    expect(names).toEqual(["late", "open", "shut"]);
  });

  it("counts the blobs the store held when the snapshot was taken", async () => {
    const queryable = await queryableHolding(open);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    const blobCount = (await heldLinksIn(queryable)).length;
    await queryable.store.commit(batchOf(late));
    expect(snapshot.blobCount).toBe(blobCount);
    expect(queryable.sourceAt(await queryable.store.snapshot()).blobCount).toBe((await heldLinksIn(queryable)).length);
    expect(queryable.sourceAt(await queryable.store.snapshot()).blobCount).toBeGreaterThan(blobCount);
  });

  it("at a snapshot taken at the count of an earlier one, gives what the source at that one gave", async () => {
    const queryable = await queryableHolding(open);
    const { blobCount } = await queryable.store.snapshot();
    await queryable.store.commit(batchOf(shut, late));
    const earlier = queryable.sourceAt(await queryable.store.snapshotAt(blobCount));
    expect(earlier.blobCount).toBe(blobCount);
    expect(await namesOf(earlier, shopRows)).toEqual(["open"]);
    expect(await citiesOf(earlier, shopRows.linksAt("home").rowsOf(place))).toEqual(["Lisbon"]);
    const { blobCount: heldCount } = await queryable.store.snapshot();
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshotAt(heldCount)), shopRows)).toEqual([
      "late",
      "open",
      "shut",
    ]);
  });

  it("is made of a snapshot that the store given to the queryable took, of what was written through that store", async () => {
    const store = new Store(new BlobsBackend(memoryDatabase()));
    const queryable = new CollectionQueryable(store, functionsMade());
    await store.commit(batchOf(open));
    expect(await namesOf(queryable.sourceAt(await store.snapshot()), shopRows)).toEqual(["open"]);
  });

  it("is not made of a snapshot of another store on the same backend than the one given to the queryable", async () => {
    const backend = new BlobsBackend(memoryDatabase());
    const queryable = new CollectionQueryable(new Store(backend), functionsMade());
    const snapshot = await new Store(backend).snapshot();
    expect(() => queryable.sourceAt(snapshot)).toThrow("the snapshot is of another store");
  });

  it("is not made of a snapshot of another store than the one the queryable reads", async () => {
    const [queryable, other] = [await queryableHolding(open), await queryableHolding(open)];
    const snapshot = await other.store.snapshot();
    expect(() => queryable.sourceAt(snapshot)).toThrow("the snapshot is of another store");
  });

  it("at a snapshot taken at a count of none, holds no blob", async () => {
    const queryable = await queryableHolding(open);
    const empty = queryable.sourceAt(await queryable.store.snapshotAt(0));
    expect(empty.blobCount).toBe(0);
    expect(await namesOf(empty, shopRows)).toEqual([]);
  });

  it("works out once the rows that one read comes to twice", async () => {
    const statements: string[] = [];
    const counting: SqliteDatabase = {
      open: () => {
        const connection = memoryDatabase().open();
        return {
          run: (statement, values) => {
            statements.push(statement);
            return connection.run(statement, values);
          },
          attach: (schemaName, database) => connection.attach(schemaName, database),
          defineFunctionNamed: (name, resultOf) => connection.defineFunctionNamed(name, resultOf),
          get isInTransaction() {
            return connection.isInTransaction;
          },
          close: () => connection.close(),
        };
      },
    };
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(counting)), functionsMade());
    await queryable.store.commit(batchOf(open, shut, late));
    const source = queryable.sourceAt(await queryable.store.snapshot());
    const statementCountOf = async (rows: UniformCollection<ValueMap>) => {
      const before = statements.length;
      await source.rowsOf(rows);
      return statements.length - before;
    };
    const linksOf = async (rows: UniformCollection<ValueMap>) =>
      (await source.rowsOf(rows)).map(({ link }) => link).sort();
    const sameCount = shopRows.rowsJoinedWhere(shopRows).same("count", "count").rows();
    expect(await linksOf(sameCount)).toHaveLength(5);
    expect(await linksOf(sameCount.union(sameCount))).toEqual(await linksOf(sameCount));
    expect(await statementCountOf(sameCount.union(sameCount))).toBe(await statementCountOf(sameCount));
  });
});

describe("the members that the source at a snapshot of a store gives", () => {
  it("are, of the blobs held, those held when the snapshot was taken, in the order they were written", async () => {
    const queryable = await queryableHolding(open);
    const heldFirst = await heldLinksIn(queryable);
    await queryable.store.commit(batchOf(shut));
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    await queryable.store.commit(batchOf(late));
    const blobs = [...heldFirst, porto.link, shut.link];
    expect(heldFirst).toContain(open.link);
    expect(await snapshot.membersOf(heldBlobs)).toEqual(blobs);
    expect(await snapshot.memberCountOf(heldBlobs)).toBe(blobs.length);
    expect(await snapshot.membersOf(heldBlobs, new Stretch(0, blobs.length + 1))).toEqual(blobs);
    expect(await snapshot.membersOf(heldBlobs, new Stretch(1, 2))).toEqual(blobs.slice(1, 3));
    expect(await snapshot.membersOf(heldBlobs, new Stretch(blobs.length - 1, 5))).toEqual(blobs.slice(-1));
    expect(await snapshot.membersOf(heldBlobs, new Stretch(blobs.length, 5))).toEqual([]);
    expect(await snapshot.membersOf(heldBlobs, new Stretch(0, 0))).toEqual([]);
  });

  it("are, of what rows link to, each blob once, where a row first links to it going through the blobs", async () => {
    const queryable = await queryableHolding(open, shut, late);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    const homes = shopRows.linksAt("home");
    const blobs = await heldLinksIn(queryable);
    const inOrderWritten = [open, shut, late].sort((a, b) => blobs.indexOf(a.link) - blobs.indexOf(b.link));
    const linked = [...new Set(inOrderWritten.map(({ data }) => data.home.link))];
    expect(await snapshot.memberCountOf(homes)).toBe(2);
    expect(await snapshot.membersOf(homes, new Stretch(0, 2))).toEqual(linked);
    expect(await snapshot.membersOf(homes, new Stretch(1, 5))).toEqual(linked.slice(1));
  });

  it("are, of rows, the link of each row", async () => {
    const queryable = await queryableHolding(open, shut, late);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    const rowLinksOf = (...shops: readonly (typeof open)[]) =>
      shops.map(({ data }) => encodeObject(shopRow, data).link).sort();
    expect((await snapshot.membersOf(shopRows)).sort()).toEqual(rowLinksOf(open, shut, late));
    expect((await snapshot.membersOf(shopRows.rowsWhere("count", 2))).sort()).toEqual(rowLinksOf(open, late));
  });
});

describe("the source at a snapshot taken before more was written", () => {
  async function snapshotBeforeLate(): Promise<Source> {
    const queryable = await queryableHolding(open, shut);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    await queryable.store.commit(batchOf(late));
    return snapshot;
  }

  it("reads the blobs of the snapshot, whether rows are taken, selected or worked out of them", async () => {
    const upperShops = functionOverObjects(shop, shopRow, ({ data }) => [{ ...data, name: data.name.toUpperCase() }]);
    const oneCity = functionGiving(cityRow, () => [{ city: "any" }]);
    const snapshot = await snapshotBeforeLate();
    expect(await namesOf(snapshot, heldBlobs.rowsOf(shop))).toEqual(["open", "shut"]);
    expect(await namesOf(snapshot, shopRows)).toEqual(["open", "shut"]);
    expect(await namesOf(snapshot, heldBlobs.rowsOf(shop).rowsWhere("count", 2))).toEqual(["open"]);
    expect(await namesOf(snapshot, heldBlobs.rowsOfFunction(upperShops))).toEqual(["OPEN", "SHUT"]);
    expect(await snapshot.rowsOf(heldBlobs.rowsOfFunction(oneCity))).toHaveLength(1);
  });

  it("reads the rows of the snapshot, whether they are selected, followed, joined or put together", async () => {
    const snapshot = await snapshotBeforeLate();
    expect(await namesOf(snapshot, shopRows.rowsWhere("count", 2))).toEqual(["open"]);
    expect(await citiesOf(snapshot, shopRows.linksAt("home").rowsOf(place))).toEqual(["Lisbon", "Porto"]);
    expect(await snapshot.rowsOf(shopRows.rowsJoinedAtLinksOf("home", heldBlobs))).toHaveLength(2);
    const closureSizeOfPlace = 3;
    expect(await snapshot.rowsOf(shopRows.rowsJoinedAtClosureOf("home", heldBlobs))).toHaveLength(
      2 * closureSizeOfPlace,
    );
    expect(await citiesOf(snapshot, cityOfShop(shopRows.rowsJoinedAt("home", places)))).toEqual(["Lisbon", "Porto"]);
    expect(await namesOf(snapshot, shopRows.rowsWhere("count", 2).union(shopRows.rowsWhere("count", 3)))).toEqual([
      "open",
      "shut",
    ]);
  });

  it("gives the blobs that rows link to under a field, and none that a row written since links to", async () => {
    const queryable = await queryableHolding(open);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    await queryable.store.commit(batchOf(shut));
    expect(await citiesOf(snapshot, cityRowsAmong(shopRows.linksAt("home")))).toEqual(["Lisbon"]);
  });

  it("reads the results of the rows in the snapshot", async () => {
    const openShops = indexOverObjects(heldBlobs, shop, shopRow, ({ data }) => {
      if (data.name === "shut") throw new Error("shut is not read");
      return [data];
    });
    const snapshot = await snapshotBeforeLate();
    expect(await namesOf(snapshot, openShops)).toEqual(["open"]);
    expect(await snapshot.rowsOf(openShops.results.rowsOf(successSchema))).toHaveLength(1);
    const failures = await snapshot.rowsOf(openShops.results.rowsOf(failureSchema));
    expect(failures.map(({ data }) => [data.input.link, data.error])).toEqual([[shut.link, "shut is not read"]]);
  });
});
