import { type EncodedObject, encodeObject, LinkValue, type Reader, readObject, type Value } from "@estoc/object";
import { any, array, boolean, integer, link, optional, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  type Collection,
  heldBlobs,
  indexOver,
  readGroupOfRows,
  SqliteBackend,
  Store,
  type UniformCollection,
} from "../src/index.ts";
import { memoryDatabases } from "./databases.ts";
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

async function storeHolding(...objects: readonly EncodedObject[]): Promise<Store> {
  const store = new Store(new SqliteBackend(memoryDatabases()), functionsMade());
  await add(store, ...objects);
  return store;
}

async function add(store: Store, ...objects: readonly EncodedObject[]): Promise<void> {
  await store.commit({
    roots: objects.map(({ link }) => link),
    blobs: [...objects.map(({ bytes }) => bytes), lisbon.bytes, porto.bytes, faro.bytes, ...schemas],
  });
}

async function namesIn(grouped: Collection, store: Store): Promise<Map<Value, readonly string[]>> {
  const names = new Map<Value, readonly string[]>();
  for await (const { data } of indexOver(grouped, namesOfGroup).boundTo(await store.snapshot()))
    names.set(data.key instanceof LinkValue ? data.key.link : data.key, data.names);
  return names;
}

async function citiesBySize(store: Store): Promise<Record<number, readonly string[]>> {
  const sizes = indexOver(shopRows.groupedBy("home"), sizeOfHome);
  const cities: Record<number, readonly string[]> = {};
  for await (const { data } of indexOver(sizes.groupedBy("size"), citiesOfGroup).boundTo(await store.snapshot()))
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
    const store = await storeHolding(open, shut, late);
    const grouped = shopRows.groupedBy("home");
    expect(await grouped.boundTo(await store.snapshot()).memberCount()).toBe(2);
    expect(await namesIn(grouped, store)).toEqual(
      new Map([
        [lisbon.link, ["open"]],
        [porto.link, ["late", "shut"]],
      ]),
    );
  });

  it("groups by a field of integers, and by one of booleans", async () => {
    const store = await storeHolding(open, shut, late);
    expect(await namesIn(shopRows.groupedBy("count"), store)).toEqual(
      new Map([
        [2, ["late", "open"]],
        [3, ["shut"]],
      ]),
    );
    expect(await namesIn(shopRows.groupedBy("isOpen"), store)).toEqual(
      new Map([
        [false, ["late", "shut"]],
        [true, ["open"]],
      ]),
    );
  });

  it("has no group where it has no row", async () => {
    const store = await storeHolding();
    expect(
      await shopRows
        .groupedBy("home")
        .boundTo(await store.snapshot())
        .members(),
    ).toEqual([]);
  });

  it("gives a group the same link while the same rows hold its key, and another once another row does", async () => {
    const store = await storeHolding(open, shut);
    const grouped = shopRows.groupedBy("home");
    const before = await grouped.boundTo(await store.snapshot()).members();
    await add(store, late);
    const after = await grouped.boundTo(await store.snapshot()).members();
    expect(before).toHaveLength(2);
    expect(after).toHaveLength(2);
    expect(after.filter((group) => before.includes(group))).toHaveLength(1);
  });

  it("is, bound to an earlier snapshot, of the rows of that snapshot", async () => {
    const store = await storeHolding(open, shut);
    const earlier = await store.snapshot();
    await add(store, late);
    const shops = indexOver(shopRows.groupedBy("home"), shopsOfHome);
    expect(await shopsByCity(shops.boundTo(await store.snapshot()))).toEqual({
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
    const store = await storeHolding(open, shut, late, shopNamed("far", 1, true, faro));
    expect(await citiesBySize(store)).toEqual({ 1: ["Faro", "Lisbon"], 2: ["Porto"] });
  });

  it("leaves out of a group a row that is no more among those grouped", async () => {
    const store = await storeHolding(open, shut, late, shopNamed("far", 1, true, faro));
    await citiesBySize(store);
    await add(store, shopNamed("new", 1, true, lisbon));
    expect(await citiesBySize(store)).toEqual({ 1: ["Faro"], 2: ["Lisbon", "Porto"] });
  });
});

describe("an index over groups", () => {
  it("reads, in the closure of a group, its rows and what the rows link to", async () => {
    const store = await storeHolding(open, shut, late);
    const shops = indexOver(shopRows.groupedBy("home"), shopsOfHome).boundTo(await store.snapshot());
    expect(await shopsByCity(shops)).toEqual({ Lisbon: ["open"], Porto: ["late", "shut"] });
  });

  it("reads again only the group that another row came into", async () => {
    const store = await storeHolding(open, shut);
    const shops = indexOver(shopRows.groupedBy("home"), shopsOfHome);
    await shopsByCity(shops.boundTo(await store.snapshot()));
    citiesRead.length = 0;
    await shopsByCity(shops.boundTo(await store.snapshot()));
    expect(citiesRead).toEqual([]);
    await add(store, late);
    await shopsByCity(shops.boundTo(await store.snapshot()));
    expect(citiesRead).toEqual(["Porto"]);
  });

  it("holds its rows for a value to be asked of them", async () => {
    const store = await storeHolding(open, shut, late);
    const shops = indexOver(shopRows.groupedBy("home"), shopsOfHome);
    const ofPorto = shops.rowsWhere("city", "Porto").boundTo(await store.snapshot());
    expect(await shopsByCity(ofPorto)).toEqual({ Porto: ["late", "shut"] });
  });

  it("keeps that its function threw on a group as a failure of that group", async () => {
    const store = await storeHolding(open, shut);
    const grouped = shopRows.groupedBy("home").boundTo(await store.snapshot());
    const failures = await failuresOf(indexOver(grouped, refusedGroups));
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
    const shops = indexOver(grouped, shopsOfHome);
    expect(grouped.isMonotone).toBe(false);
    expect(shops.isMonotone).toBe(false);
    expect(shops.rowsWhere("city", "Porto").isMonotone).toBe(false);
    expect(shops.results.isMonotone).toBe(false);
    expect(shops.union(indexOver(heldBlobs, shopsOfHome)).isMonotone).toBe(false);
  });
});
