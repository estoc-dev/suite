import { type EncodedObject, encodeObject, LinkValue, type ValueMap } from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  type Collection,
  CollectionQueryable,
  failureSchema,
  heldBlobs,
  indexOver,
  successSchema,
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
const cityOfShop = (entries: ReturnType<typeof shopRows.rowsJoinedAt<"home", { readonly city: string }>>) =>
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

async function rowsOf<F extends ValueMap>(rows: AsyncIterable<EncodedObject<F>>): Promise<EncodedObject<F>[]> {
  const listed: EncodedObject<F>[] = [];
  for await (const row of rows) listed.push(row);
  return listed;
}

const linksOf = async (rows: AsyncIterable<EncodedObject>) => (await rowsOf(rows)).map(({ link }) => link).sort();

const namesOf = async (rows: AsyncIterable<EncodedObject<{ readonly name: string }>>) =>
  (await rowsOf(rows)).map(({ data }) => data.name).sort();

const citiesOf = async (rows: AsyncIterable<EncodedObject<{ readonly city: string }>>) =>
  (await rowsOf(rows)).map(({ data }) => data.city).sort();

describe("a collection bound to a snapshot of a store", () => {
  it("gives no row of what was written since, and gives it once bound to a later snapshot", async () => {
    const queryable = await queryableHolding(open);
    const bound = shopRows.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(await namesOf(bound)).toEqual(["open"]);
    await queryable.store.commit(batchOf(late));
    expect(await namesOf(bound)).toEqual(["open"]);
    expect(await namesOf(bound.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "late",
      "open",
    ]);
    expect(await namesOf(bound)).toEqual(["open"]);
  });

  it("gives the rows of an earlier snapshot after those of a later one were read", async () => {
    const queryable = await queryableHolding(open);
    const earlier = queryable.collectionOf(await queryable.store.snapshot());
    await queryable.store.commit(batchOf(shut, late));
    const later = queryable.collectionOf(await queryable.store.snapshot());
    const cities = cityOfShop(shopRows.rowsJoinedAt("home", places));
    expect(await namesOf(shopRows.boundTo(later))).toEqual(["late", "open", "shut"]);
    expect(await citiesOf(cities.boundTo(later))).toEqual(["Lisbon", "Porto"]);
    expect(await namesOf(shopRows.boundTo(earlier))).toEqual(["open"]);
    expect(await citiesOf(cities.boundTo(earlier))).toEqual(["Lisbon"]);
    expect(await citiesOf(shopRows.linksAt("home").rowsOf(place).boundTo(earlier))).toEqual(["Lisbon"]);
    expect(await namesOf(shopRows.boundTo(later))).toEqual(["late", "open", "shut"]);
  });

  it("orders its rows by the fields named", async () => {
    const queryable = await queryableHolding(open, shut, late);
    const bound = shopRows.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    const names = (await rowsOf(bound.orderedBy("count", "name"))).map(({ data }) => data.name);
    expect(names).toEqual(["late", "open", "shut"]);
  });

  it("counts the blobs the store held when the snapshot was taken", async () => {
    const queryable = await queryableHolding(open);
    const snapshot = queryable.collectionOf(await queryable.store.snapshot());
    const blobCount = (await heldLinksIn(queryable)).length;
    await queryable.store.commit(batchOf(late));
    expect(snapshot.blobCount).toBe(blobCount);
    expect(shopRows.boundTo(snapshot).rowsWhere("count", 2).blobCount).toBe(blobCount);
    expect(queryable.collectionOf(await queryable.store.snapshot()).blobCount).toBe(
      (await heldLinksIn(queryable)).length,
    );
    expect(queryable.collectionOf(await queryable.store.snapshot()).blobCount).toBeGreaterThan(blobCount);
  });

  it("taken at the count of an earlier one, gives what that one gave", async () => {
    const queryable = await queryableHolding(open);
    const { blobCount } = await queryable.store.snapshot();
    await queryable.store.commit(batchOf(shut, late));
    const earlier = queryable.collectionOf(await queryable.store.snapshotAt(blobCount));
    expect(earlier.blobCount).toBe(blobCount);
    expect(await namesOf(shopRows.boundTo(earlier))).toEqual(["open"]);
    expect(await citiesOf(shopRows.linksAt("home").rowsOf(place).boundTo(earlier))).toEqual(["Lisbon"]);
    const { blobCount: heldCount } = await queryable.store.snapshot();
    expect(
      await namesOf(shopRows.boundTo(queryable.collectionOf(await queryable.store.snapshotAt(heldCount)))),
    ).toEqual(["late", "open", "shut"]);
  });

  it("is made of a snapshot that the store given to the queryable took, of what was written through that store", async () => {
    const store = new Store(new BlobsBackend(memoryDatabase()));
    const queryable = new CollectionQueryable(store, functionsMade());
    await store.commit(batchOf(open));
    expect(await namesOf(shopRows.boundTo(queryable.collectionOf(await store.snapshot())))).toEqual(["open"]);
  });

  it("is not made of a snapshot of another store on the same backend than the one given to the queryable", async () => {
    const backend = new BlobsBackend(memoryDatabase());
    const queryable = new CollectionQueryable(new Store(backend), functionsMade());
    const snapshot = await new Store(backend).snapshot();
    expect(() => queryable.collectionOf(snapshot)).toThrow("the snapshot is of another store");
  });

  it("is not made of a snapshot of another store than the one the queryable reads", async () => {
    const [queryable, other] = [await queryableHolding(open), await queryableHolding(open)];
    const snapshot = await other.store.snapshot();
    expect(() => queryable.collectionOf(snapshot)).toThrow("the snapshot is of another store");
  });

  it("taken at a count of none, holds no blob", async () => {
    const queryable = await queryableHolding(open);
    const empty = queryable.collectionOf(await queryable.store.snapshotAt(0));
    expect(empty.blobCount).toBe(0);
    expect(await namesOf(shopRows.boundTo(empty))).toEqual([]);
  });

  it("is left as it was by binding it to another", async () => {
    const queryable = await queryableHolding(open);
    const earlier = shopRows.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    await queryable.store.commit(batchOf(late));
    const later = earlier.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(later.blobCount).toBeGreaterThan(earlier.blobCount);
    expect(await namesOf(earlier)).toEqual(["open"]);
  });
});

describe("the members of a collection bound to a snapshot of a store", () => {
  it("are, of the snapshot, the blobs held when it was taken, in the order they were written", async () => {
    const queryable = await queryableHolding(open);
    const heldFirst = await heldLinksIn(queryable);
    await queryable.store.commit(batchOf(shut));
    const snapshot = queryable.collectionOf(await queryable.store.snapshot());
    await queryable.store.commit(batchOf(late));
    const blobs = [...heldFirst, porto.link, shut.link];
    expect(heldFirst).toContain(open.link);
    expect(await snapshot.members()).toEqual(blobs);
    expect(await snapshot.memberCount()).toBe(blobs.length);
    expect(await snapshot.membersFrom(0, blobs.length + 1)).toEqual(blobs);
    expect(await snapshot.membersFrom(1, 2)).toEqual(blobs.slice(1, 3));
    expect(await snapshot.membersFrom(blobs.length - 1, 5)).toEqual(blobs.slice(-1));
    expect(await snapshot.membersFrom(blobs.length, 5)).toEqual([]);
    expect(await snapshot.membersFrom(0, 0)).toEqual([]);
  });

  it("are, of what rows link to, each blob once, where a row first links to it going through the blobs", async () => {
    const queryable = await queryableHolding(open, shut, late);
    const homes = shopRows.linksAt("home").boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    const blobs = await heldLinksIn(queryable);
    const inOrderWritten = [open, shut, late].sort((a, b) => blobs.indexOf(a.link) - blobs.indexOf(b.link));
    const linked = [...new Set(inOrderWritten.map(({ data }) => data.home.link))];
    expect(await homes.memberCount()).toBe(2);
    expect(await homes.membersFrom(0, 2)).toEqual(linked);
    expect(await homes.membersFrom(1, 5)).toEqual(linked.slice(1));
  });

  it("are, of rows, the rows as they come when gone through", async () => {
    const queryable = await queryableHolding(open, shut, late);
    const bound = shopRows.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    const links = (await rowsOf(bound)).map(({ link }) => link);
    expect(await bound.membersFrom(0, 3)).toEqual(links);
    expect(await bound.membersFrom(2, 3)).toEqual(links.slice(2));
    expect(await bound.rowsWhere("count", 2).membersFrom(1, 1)).toEqual(
      (await rowsOf(bound.rowsWhere("count", 2))).map(({ link }) => link).slice(1),
    );
  });

  it.each([
    [-1, 1],
    [0, -1],
    [0.5, 1],
    [0, 2 ** 53],
  ])("are not read from %s for %s, which are not both counts of members", async (start, count) => {
    const queryable = await queryableHolding(open);
    await expect(queryable.collectionOf(await queryable.store.snapshot()).membersFrom(start, count)).rejects.toThrow(
      "is no count",
    );
  });
});

describe("what is made of a collection bound to a snapshot", () => {
  async function snapshotBeforeLate(): Promise<Collection> {
    const queryable = await queryableHolding(open, shut);
    const snapshot = queryable.collectionOf(await queryable.store.snapshot());
    await queryable.store.commit(batchOf(late));
    return snapshot;
  }

  it("reads the blobs of the snapshot, whether rows are taken, selected or worked out of them", async () => {
    const upperShops = functionOverObjects(shop, shopRow, ({ data }) => [{ ...data, name: data.name.toUpperCase() }]);
    const oneCity = functionGiving(cityRow, () => [{ city: "any" }]);
    const snapshot = await snapshotBeforeLate();
    expect(await namesOf(snapshot.rowsOf(shop))).toEqual(["open", "shut"]);
    expect(await namesOf(shopRowsAmong(snapshot))).toEqual(["open", "shut"]);
    expect(await namesOf(snapshot.rowsOf(shop).rowsWhere("count", 2))).toEqual(["open"]);
    expect(await namesOf(indexOver(snapshot, upperShops))).toEqual(["OPEN", "SHUT"]);
    expect(await rowsOf(indexOver(snapshot, oneCity))).toHaveLength(1);
  });

  it("reads the rows of the snapshot, whether they are selected, followed, joined or put together", async () => {
    const bound = shopRows.boundTo(await snapshotBeforeLate());
    expect(await namesOf(bound.rowsWhere("count", 2))).toEqual(["open"]);
    expect(await citiesOf(bound.linksAt("home").rowsOf(place))).toEqual(["Lisbon", "Porto"]);
    expect(await namesOf(bound.rowsOfEachLinkFrom("home"))).toEqual(["open", "shut"]);
    const closureSizeOfPlace = 3;
    expect(await namesOf(bound.rowsOfEachInClosureAt("home"))).toEqual([
      ...Array(closureSizeOfPlace).fill("open"),
      ...Array(closureSizeOfPlace).fill("shut"),
    ]);
    expect(await citiesOf(cityOfShop(bound.rowsJoinedAt("home", places)))).toEqual(["Lisbon", "Porto"]);
    expect(await bound.rowsJoinedWhere("home", shopRows, "home").memberCount()).toBe(2);
    expect(await namesOf(bound.union(shopRows.rowsWhere("count", 3)))).toEqual(["open", "shut"]);
    expect(await namesOf(shopRows.rowsWhere("count", 3).union(bound))).toEqual(["open", "shut"]);
  });

  it("gives under `rowsWhere` the rows that are selected before it is bound, once and twice over", async () => {
    const queryable = await queryableHolding(open, shut, late);
    const snapshot = queryable.collectionOf(await queryable.store.snapshot());
    const bound = shopRows.boundTo(snapshot);
    expect(await linksOf(bound.rowsWhere("count", 2))).toEqual(
      await linksOf(shopRows.rowsWhere("count", 2).boundTo(snapshot)),
    );
    const home = new LinkValue(porto.link);
    expect(await linksOf(bound.rowsWhere("count", 2).rowsWhere("home", home))).toEqual(
      await linksOf(shopRows.rowsWhere("count", 2).rowsWhere("home", home).boundTo(snapshot)),
    );
    expect(await namesOf(bound.rowsWhere("count", 2).rowsWhere("home", home))).toEqual(["late"]);
  });

  it("gives the blobs that its rows link to under a field, and none that a row written since links to", async () => {
    const queryable = await queryableHolding(open);
    const bound = shopRows.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    await queryable.store.commit(batchOf(shut));
    expect(await citiesOf(cityRowsAmong(bound.linksAt("home")))).toEqual(["Lisbon"]);
  });

  it("reads the results of the rows in the snapshot", async () => {
    const openShops = indexOverObjects(heldBlobs, shop, shopRow, ({ data }) => {
      if (data.name === "shut") throw new Error("shut is not read");
      return [data];
    });
    const named = openShops.boundTo(await snapshotBeforeLate());
    expect(await namesOf(named)).toEqual(["open"]);
    expect(await rowsOf(named.results.rowsOf(successSchema))).toHaveLength(1);
    const failures = await rowsOf(named.results.rowsOf(failureSchema));
    expect(failures.map(({ data }) => [data.input.link, data.error])).toEqual([[shut.link, "shut is not read"]]);
  });

  it("is put together with what is bound to the same collection, and with nothing bound to another of the same snapshot", async () => {
    const queryable = await queryableHolding(open, shut);
    const snapshot = await queryable.store.snapshot();
    const [collection, other] = [queryable.collectionOf(snapshot), queryable.collectionOf(snapshot)];
    const [two, three] = [shopRows.rowsWhere("count", 2), shopRows.rowsWhere("count", 3)];
    expect(await namesOf(two.boundTo(collection).union(three.boundTo(collection)))).toEqual(["open", "shut"]);
    expect(() => two.boundTo(collection).union(three.boundTo(other))).toThrow(/more than one/);
  });

  it("is joined to what is bound to the same collection or to none, and to nothing bound to another", async () => {
    const queryable = await queryableHolding(open);
    const earlier = queryable.collectionOf(await queryable.store.snapshot());
    await queryable.store.commit(batchOf(shut));
    const later = queryable.collectionOf(await queryable.store.snapshot());
    const bound = shopRows.boundTo(earlier);
    expect(await citiesOf(cityOfShop(bound.rowsJoinedAt("home", places)))).toEqual(["Lisbon"]);
    expect(await citiesOf(cityOfShop(bound.rowsJoinedAt("home", places.boundTo(earlier))))).toEqual(["Lisbon"]);
    expect(await citiesOf(cityOfShop(shopRows.rowsJoinedAt("home", places.boundTo(earlier))))).toEqual(["Lisbon"]);
    expect(await bound.rowsJoinedWhere("home", shopRows.boundTo(earlier), "home").memberCount()).toBe(1);
    expect(() => bound.rowsJoinedAt("home", places.boundTo(later))).toThrow(/more than one/);
    expect(() => bound.rowsJoinedWhere("home", shopRows.boundTo(later), "home")).toThrow(/more than one/);
    const unbound = cityOfShop(shopRows.rowsJoinedAt("home", places));
    await expect(rowsOf(unbound)).rejects.toThrow(/has none/);
    expect(await citiesOf(unbound.boundTo(later))).toEqual(["Lisbon", "Porto"]);
  });
});

describe("a collection bound to no source", () => {
  it("throws when it is read", async () => {
    const queryable = await queryableHolding(open);
    await expect(rowsOf(shopRows)).rejects.toThrow(/has none/);
    await expect(rowsOf(shopRows.orderedBy("name"))).rejects.toThrow(/has none/);
    await expect(shopRows.orderedBy("name").rowsFrom(0, 1)).rejects.toThrow(/has none/);
    await expect(shopRows.memberCount()).rejects.toThrow(/has none/);
    await expect(heldBlobs.membersFrom(0, 1)).rejects.toThrow(/has none/);
    expect(() => shopRows.blobCount).toThrow(/has none/);
    expect(() => heldBlobs.blobCount).toThrow(/has none/);
    const unbound = shopRows.boundTo(queryable.collectionOf(await queryable.store.snapshot())).boundTo(heldBlobs);
    await expect(rowsOf(unbound)).rejects.toThrow(/has none/);
  });
});
