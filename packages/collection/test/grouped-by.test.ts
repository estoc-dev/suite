import { type EncodedObject, encodeObject, LinkValue, type Reader, readObject, type Value } from "@estoc/object";
import { any, array, boolean, integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  type Collection,
  CollectionQueryable,
  heldBlobs,
  readGroupOfRows,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf, functionGiving, functionsMade } from "./objects.ts";

const place = schema("Place", { city: string() });
const fields = { name: string(), count: integer(), isOpen: boolean(), home: link(), note: optional(string()) };
const shop = schema("Shop", fields);
const schemas = [place, shop].flatMap(({ blobs }) => blobs);

const shopRows = heldBlobs.rowsOf(shop);

const lisbon = encodeObject(place, { city: "Lisbon" });
const porto = encodeObject(place, { city: "Porto" });
const faro = encodeObject(place, { city: "Faro" });
const shopNamed = (name: string, count: number, isOpen: boolean, home: EncodedObject) =>
  encodeObject(shop, { name, count, isOpen, home: new LinkValue(home.link) });
const open = shopNamed("open", 2, true, lisbon);
const shut = shopNamed("shut", 3, false, porto);
const late = shopNamed("late", 2, false, porto);

const namesByKey = schema("Names By Key", { key: any(), names: array(string()) });
const namesOfGroup = functionGiving(namesByKey, async function* ({ link }, reader) {
  const { key, rows } = await readGroupOfRows(reader, link, shop);
  yield { key, names: rows.map(({ data }) => data.name).sort() };
});

async function cityAt(key: Value, reader: Reader): Promise<string> {
  if (!(key instanceof LinkValue)) throw new Error("the shops are grouped by a link");
  return (await readObject(reader, key.link, place)).data.city;
}

const citiesRead: string[] = [];
const shopsOfCity = schema("Shops Of City", { city: string(), names: array(string()) });
const shopsOfHome = functionGiving(shopsOfCity, async function* ({ link }, reader) {
  const { key, rows } = await readGroupOfRows(reader, link, shop);
  const city = await cityAt(key, reader);
  citiesRead.push(city);
  yield { city, names: rows.map(({ data }) => data.name).sort() };
});

const sizeOfCity = schema("Size Of City", { city: string(), size: integer() });
const sizeOfHome = functionGiving(sizeOfCity, async function* ({ link }, reader) {
  const { key, rows } = await readGroupOfRows(reader, link, shop);
  yield { city: await cityAt(key, reader), size: rows.length };
});

const citiesOfSize = schema("Cities Of Size", { size: any(), cities: array(string()) });
const citiesOfGroup = functionGiving(citiesOfSize, async function* ({ link }, reader) {
  const { key, rows } = await readGroupOfRows(reader, link, sizeOfCity);
  yield { size: key, cities: rows.map(({ data }) => data.city).sort() };
});

const refusedGroups = functionGiving(shopsOfCity, () => {
  throw new Error("no group is read");
});

async function queryableHolding(...objects: readonly EncodedObject[]): Promise<CollectionQueryable> {
  const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
  await add(queryable, ...objects);
  return queryable;
}

async function add(queryable: CollectionQueryable, ...objects: readonly EncodedObject[]): Promise<void> {
  await queryable.store.commit({
    roots: objects.map(({ link }) => link),
    blobs: [...objects.map(({ bytes }) => bytes), lisbon.bytes, porto.bytes, faro.bytes, ...schemas],
  });
}

async function namesIn(grouped: Collection, queryable: CollectionQueryable): Promise<Map<Value, readonly string[]>> {
  const names = new Map<Value, readonly string[]>();
  for await (const { data } of grouped
    .rowsOfFunction(namesOfGroup)
    .boundTo(queryable.collectionOf(await queryable.store.snapshot())))
    names.set(data.key instanceof LinkValue ? data.key.link : data.key, data.names);
  return names;
}

async function citiesBySize(queryable: CollectionQueryable): Promise<Record<number, readonly string[]>> {
  const sizes = shopRows.groupedBy("home").rowsOfFunction(sizeOfHome);
  const cities: Record<number, readonly string[]> = {};
  for await (const { data } of sizes
    .groupedBy("size")
    .rowsOfFunction(citiesOfGroup)
    .boundTo(queryable.collectionOf(await queryable.store.snapshot())))
    cities[data.size as number] = data.cities;
  return cities;
}

async function shopsByCity(rows: UniformCollection<{ city: string; names: readonly string[] }>) {
  const names: Record<string, readonly string[]> = {};
  for await (const { data } of rows) names[data.city] = data.names;
  return names;
}

describe("a collection grouped by a field", () => {
  it("has one group for each value the rows hold under the field, with every row that holds it", async () => {
    const queryable = await queryableHolding(open, shut, late);
    const grouped = shopRows.groupedBy("home");
    expect(await grouped.boundTo(queryable.collectionOf(await queryable.store.snapshot())).memberCount()).toBe(2);
    expect(await namesIn(grouped, queryable)).toEqual(
      new Map([
        [lisbon.link, ["open"]],
        [porto.link, ["late", "shut"]],
      ]),
    );
  });

  it("groups by a field of integers, and by one of booleans", async () => {
    const queryable = await queryableHolding(open, shut, late);
    expect(await namesIn(shopRows.groupedBy("count"), queryable)).toEqual(
      new Map([
        [2, ["late", "open"]],
        [3, ["shut"]],
      ]),
    );
    expect(await namesIn(shopRows.groupedBy("isOpen"), queryable)).toEqual(
      new Map([
        [false, ["late", "shut"]],
        [true, ["open"]],
      ]),
    );
  });

  it("has no group where it has no row", async () => {
    const queryable = await queryableHolding();
    expect(
      await shopRows
        .groupedBy("home")
        .boundTo(queryable.collectionOf(await queryable.store.snapshot()))
        .members(),
    ).toEqual([]);
  });

  it("gives a group the same link while the same rows hold its key, and another once another row does", async () => {
    const queryable = await queryableHolding(open, shut);
    const grouped = shopRows.groupedBy("home");
    const before = await grouped.boundTo(queryable.collectionOf(await queryable.store.snapshot())).members();
    await add(queryable, late);
    const after = await grouped.boundTo(queryable.collectionOf(await queryable.store.snapshot())).members();
    expect(before).toHaveLength(2);
    expect(after).toHaveLength(2);
    expect(after.filter((group) => before.includes(group))).toHaveLength(1);
  });

  it("is, bound to an earlier snapshot, of the rows of that snapshot", async () => {
    const queryable = await queryableHolding(open, shut);
    const earlier = queryable.collectionOf(await queryable.store.snapshot());
    await add(queryable, late);
    const shops = shopRows.groupedBy("home").rowsOfFunction(shopsOfHome);
    expect(await shopsByCity(shops.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual({
      Lisbon: ["open"],
      Porto: ["late", "shut"],
    });
    expect(await shopsByCity(shops.boundTo(earlier))).toEqual({ Lisbon: ["open"], Porto: ["shut"] });
  });

  it("refuses a field that a row may leave out", () => {
    expect(() => shopRows.groupedBy("note")).toThrow(
      "a row of Shop may leave out note, and each row grouped has a key",
    );
  });

  it("groups rows that were read of groups", async () => {
    const queryable = await queryableHolding(open, shut, late, shopNamed("far", 1, true, faro));
    expect(await citiesBySize(queryable)).toEqual({ 1: ["Faro", "Lisbon"], 2: ["Porto"] });
  });

  it("leaves out of a group a row that is no more among those grouped", async () => {
    const queryable = await queryableHolding(open, shut, late, shopNamed("far", 1, true, faro));
    await citiesBySize(queryable);
    await add(queryable, shopNamed("new", 1, true, lisbon));
    expect(await citiesBySize(queryable)).toEqual({ 1: ["Faro"], 2: ["Lisbon", "Porto"] });
  });
});

describe("an index over groups", () => {
  it("reads, in the closure of a group, its rows and what the rows link to", async () => {
    const queryable = await queryableHolding(open, shut, late);
    const shops = shopRows
      .groupedBy("home")
      .rowsOfFunction(shopsOfHome)
      .boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(await shopsByCity(shops)).toEqual({ Lisbon: ["open"], Porto: ["late", "shut"] });
  });

  it("reads again only the group that another row came into", async () => {
    const queryable = await queryableHolding(open, shut);
    const shops = shopRows.groupedBy("home").rowsOfFunction(shopsOfHome);
    await shopsByCity(shops.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    citiesRead.length = 0;
    await shopsByCity(shops.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    expect(citiesRead).toEqual([]);
    await add(queryable, late);
    await shopsByCity(shops.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    expect(citiesRead).toEqual(["Porto"]);
  });

  it("holds its rows for a value to be asked of them", async () => {
    const queryable = await queryableHolding(open, shut, late);
    const shops = shopRows.groupedBy("home").rowsOfFunction(shopsOfHome);
    const ofPorto = shops.rowsWhere("city", "Porto").boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(await shopsByCity(ofPorto)).toEqual({ Porto: ["late", "shut"] });
  });

  it("keeps that its function threw on a group as a failure of that group", async () => {
    const queryable = await queryableHolding(open, shut);
    const grouped = shopRows.groupedBy("home").boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    const failures = await failuresOf(grouped.rowsOfFunction(refusedGroups));
    expect(failures.map(({ input }) => input).sort()).toEqual([...(await grouped.members())].sort());
    expect(new Set(failures.map(({ error }) => error))).toEqual(new Set(["no group is read"]));
  });
});

describe("whether a collection is monotone", () => {
  it("is so for the blobs held, and for rows, results and links read of them", () => {
    expect(heldBlobs.isMonotone).toBe(true);
    expect(shopRows.isMonotone).toBe(true);
    expect(shopRows.rowsWhere("count", 2).union(shopRows.rowsWhere("count", 3)).isMonotone).toBe(true);
    expect(shopRows.results.isMonotone).toBe(true);
    expect(shopRows.linksAt("home").isMonotone).toBe(true);
  });

  it("is not so for groups, nor for what is read of them", () => {
    const grouped = shopRows.groupedBy("home");
    const shops = grouped.rowsOfFunction(shopsOfHome);
    expect(grouped.isMonotone).toBe(false);
    expect(shops.isMonotone).toBe(false);
    expect(shops.rowsWhere("city", "Porto").isMonotone).toBe(false);
    expect(shops.results.isMonotone).toBe(false);
    expect(shops.union(heldBlobs.rowsOfFunction(shopsOfHome)).isMonotone).toBe(false);
  });

  it("is not so for rows put in order, nor for what is read of them, and is so for those within a range of a field", () => {
    const ordered = shopRows.orderedBy("name");
    expect(ordered.isMonotone).toBe(false);
    expect(ordered.rowsWithin("index", 0, 2).isMonotone).toBe(false);
    expect(ordered.linksAt("row").rowsOf(shopRows.rowSchema).isMonotone).toBe(false);
    expect(shopRows.rowsWithin("count", 0, 2).isMonotone).toBe(true);
  });
});
