import { type EncodedObject, encodeObject, LinkValue } from "@estoc/object";
import { integer, link, optional, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { heldBlobs, SqliteBackend, Store, type UniformCollection } from "../src/index.ts";
import { memoryDatabases } from "./databases.ts";
import { functionsMade } from "./objects.ts";

const place = schema("Place", { city: string() });
const shop = schema("Shop", { name: string(), count: integer(), home: link(), note: optional(string()) });
const schemas = [place, shop].flatMap(({ blobs }) => blobs);

const shopRows = heldBlobs.rowsOf(shop);

const lisbon = encodeObject(place, { city: "Lisbon" });
const porto = encodeObject(place, { city: "Porto" });
const shopNamed = (name: string, count: number, home: EncodedObject) =>
  encodeObject(shop, { name, count, home: new LinkValue(home.link) });
const open = shopNamed("open", 2, lisbon);
const shut = shopNamed("shut", 3, porto);
const late = shopNamed("late", 2, porto);
const also = shopNamed("also", 2, porto);

async function storeHolding(...objects: readonly EncodedObject[]): Promise<Store> {
  const store = new Store(new SqliteBackend(memoryDatabases()), functionsMade());
  await add(store, ...objects);
  return store;
}

async function add(store: Store, ...objects: readonly EncodedObject[]): Promise<void> {
  await store.commit({
    roots: objects.map(({ link }) => link),
    blobs: [...objects.map(({ bytes }) => bytes), lisbon.bytes, porto.bytes, ...schemas],
  });
}

async function namesIn(rows: UniformCollection<{ readonly name: string }>): Promise<string[]> {
  const names: string[] = [];
  for await (const { data } of rows) names.push(data.name);
  return names.sort();
}

const smallestOfEachHome = shopRows.orderedBy("count").firstOfEach("home");

describe("the first of the rows in an order, of each value they hold under a field", () => {
  it("is one row for each value, the one that comes first of those that hold it", async () => {
    const store = await storeHolding(open, shut, late);
    const smallest = smallestOfEachHome.boundTo(await store.snapshot());
    expect(await namesIn(smallest)).toEqual(["late", "open"]);
    expect(await smallest.memberCount()).toBe(2);
  });

  it("is the row of the least link, of those the order leaves together", async () => {
    const store = await storeHolding(late, also);
    const [first] = [late, also].map(({ link }) => link).sort();
    expect(await smallestOfEachHome.boundTo(await store.snapshot()).members()).toEqual([first]);
  });

  it("is no row where there is none", async () => {
    const store = await storeHolding();
    expect(await smallestOfEachHome.boundTo(await store.snapshot()).members()).toEqual([]);
  });

  it("is, bound to an earlier snapshot, of the rows of that snapshot", async () => {
    const store = await storeHolding(open, shut);
    const earlier = await store.snapshot();
    await add(store, late);
    expect(await namesIn(smallestOfEachHome.boundTo(earlier))).toEqual(["open", "shut"]);
    expect(await namesIn(smallestOfEachHome.boundTo(await store.snapshot()))).toEqual(["late", "open"]);
    expect(smallestOfEachHome.isMonotone).toBe(false);
  });

  it("is asked for the rows that hold a value, as the rows it is of are", async () => {
    const store = await storeHolding(open, shut, late);
    const ofPorto = smallestOfEachHome.rowsWhere("home", new LinkValue(porto.link));
    expect(await namesIn(ofPorto.boundTo(await store.snapshot()))).toEqual(["late"]);
  });

  it("refuses a field that a row may leave out", () => {
    expect(() => shopRows.orderedBy("count").firstOfEach("note")).toThrow(
      "a row of Shop may leave out note, and each row grouped has a key",
    );
  });
});
