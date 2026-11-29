import { type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  collectionOf,
  heldBlobs,
  indexOver,
  linkedBlob,
  MemoryBackend,
  memberObjectOf,
  type Scannable,
  Store,
  successSchema,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf } from "./objects.ts";

const place = schema("Place", { city: string() });
const fields = { name: string(), count: integer(), home: link() };
const shop = schema("Shop", fields);
const shopRow = schema("Shop Row", fields);
const schemas = [place, shop].flatMap(({ blobs }) => blobs);

const member = memberObjectOf(shop);
const shopRows = heldBlobs.rowsTaking(shopRow, {
  name: member.field("name"),
  count: member.field("count"),
  home: member.field("home"),
});

const lisbon = encodeObject(place, { city: "Lisbon" });
const porto = encodeObject(place, { city: "Porto" });
const shopNamed = (name: string, count: number, home: EncodedObject) =>
  encodeObject(shop, { name, count, home: new LinkValue(home.link) });
const [open, shut, late] = [shopNamed("open", 2, lisbon), shopNamed("shut", 3, porto), shopNamed("late", 2, porto)];

const batchOf = (...objects: readonly EncodedObject[]) => ({
  roots: objects.map(({ link }) => link),
  blobs: [...objects.map(({ bytes }) => bytes), lisbon.bytes, porto.bytes, ...schemas],
});

async function storeHolding(...objects: readonly EncodedObject[]): Promise<Store> {
  const store = new Store(new MemoryBackend());
  await store.write(batchOf(...objects));
  return store;
}

async function collectionIn(store: Store, members: readonly Link<unknown>[]): Promise<Scannable> {
  const collection = collectionOf(members);
  await store.write({ roots: [collection.link], blobs: [collection.bytes, ...collection.schema.blobs] });
  return store.heldCollection(collection.link);
}

async function rowLinksIn(scannable: Scannable, index: UniformCollection<typeof open.data>): Promise<Link<unknown>[]> {
  const links: Link<unknown>[] = [];
  for await (const row of await scannable.scan(index)) links.push(row.link);
  return links.sort();
}

const namesIn = async (scannable: Scannable, index: UniformCollection<{ readonly name: string }>) => {
  const names: string[] = [];
  for await (const { data } of await scannable.scan(index)) names.push(data.name);
  return names.sort();
};

describe("the rows that a scan gave of an index", () => {
  it("give under `rowsWhere` the rows that the index gives under it, once and twice over", async () => {
    const store = await storeHolding(open, shut, late);
    const rows = await store.scan(shopRows);
    expect(await rowLinksIn(store, rows.rowsWhere("count", 2))).toEqual(
      await rowLinksIn(store, shopRows.rowsWhere("count", 2)),
    );
    const home = new LinkValue(porto.link);
    expect(await rowLinksIn(store, rows.rowsWhere("count", 2).rowsWhere("home", home))).toEqual(
      await rowLinksIn(store, shopRows.rowsWhere("count", 2).rowsWhere("home", home)),
    );
    expect(await namesIn(store, rows.rowsWhere("count", 2).rowsWhere("home", home))).toEqual(["late"]);
  });

  it("are all that a scan of them gives", async () => {
    const store = await storeHolding(open, shut);
    const rows = await store.scan(shopRows);
    expect(await rowLinksIn(store, rows)).toEqual(await rowLinksIn(store, shopRows));
    expect(rows.rowSchema).toBe(shopRows.rowSchema);
  });

  it("give none of what was written since the scan, which a later scan of the index gives", async () => {
    const store = await storeHolding(open);
    const rows = await store.scan(shopRows);
    const withTwo = rows.rowsWhere("count", 2);
    expect(await namesIn(store, withTwo)).toEqual(["open"]);
    await store.write(batchOf(late));
    expect(await namesIn(store, withTwo)).toEqual(["open"]);
    expect(await namesIn(store, rows.rowsWhere("count", 2))).toEqual(["open"]);
    expect(await namesIn(store, (await store.scan(shopRows)).rowsWhere("count", 2))).toEqual(["late", "open"]);
  });

  it("are selected over a collection as they are over a store", async () => {
    const store = await storeHolding(open, shut, late);
    const collection = await collectionIn(store, [open.link, shut.link]);
    const rows = await collection.scan(shopRows);
    expect(await namesIn(collection, rows.rowsWhere("count", 2))).toEqual(["open"]);
    expect(await namesIn(store, rows.rowsWhere("count", 3))).toEqual(["shut"]);
  });

  it("are given over a collection that the index gives no row of", async () => {
    const store = await storeHolding(open);
    const rows = await store.scan(shopRows);
    const collection = await collectionIn(store, [lisbon.link]);
    expect(await namesIn(collection, shopRows)).toEqual([]);
    expect(await namesIn(collection, rows)).toEqual(["open"]);
    expect((await collection.scan(rows)).blobCount).toBe(1);
  });

  it("are refused by a scan over blobs that leave out one a row links to", async () => {
    const store = await storeHolding(open, shut);
    const rows = await store.scan(shopRows);
    const collection = await collectionIn(store, [open.link]);
    await expect(collection.scan(rows.rowsWhere("name", "open"))).rejects.toThrow(
      `what it is over gives no blob for ${porto.link} of its closure`,
    );
  });

  it("give the blobs that they link to under a field", async () => {
    const cities = schema("City", { city: string() });
    const store = await storeHolding(open);
    const rows = await store.scan(shopRows);
    await store.write(batchOf(shut));
    const homes = rows.linksAt("home").rowsTaking(cities, { city: memberObjectOf(place).field("city") });
    const listed: string[] = [];
    for await (const { data } of await store.scan(homes)) listed.push(data.city);
    expect(listed).toEqual(["Lisbon"]);
  });

  it("are in a union with the rows of an index", async () => {
    const store = await storeHolding(open);
    const rows = await store.scan(shopRows);
    await store.write(batchOf(shut, late));
    expect(await namesIn(store, rows.union(shopRows.rowsWhere("count", 3)))).toEqual(["open", "shut"]);
  });

  it("are joined to the rows of an index that reads linkedBlob, and are no such index", async () => {
    const cities = schema("City", { city: string() });
    const cityOfLinked = linkedBlob.rowsTaking(cities, { city: memberObjectOf(place).field("city") });
    const store = await storeHolding(open);
    const rows = await store.scan(shopRows);
    await store.write(batchOf(shut));
    const joined: { name: string; city: string }[] = [];
    for await (const { data } of await store.scan(rows.rowsJoinedAt("home", cityOfLinked)))
      joined.push({ name: data.name, city: data.city });
    expect(joined).toEqual([{ name: "open", city: "Lisbon" }]);
    const homes = heldBlobs.rowsTaking(schema("Home", { place: link() }), { place: member.field("home") });
    // @ts-expect-error The rows that a scan gave are not an index.
    expect(() => homes.rowsJoinedAt("place", rows)).toThrow("this one reads something else");
  });

  it("count the blobs of the scan that gave them, and a scan of what is made of them those of its own", async () => {
    const store = await storeHolding(open);
    const rows = await store.scan(shopRows);
    const withTwo = rows.rowsWhere("count", 2);
    const heldCount = rows.blobCount;
    expect((await store.scan(withTwo)).blobCount).toBe(heldCount);
    await store.write(batchOf(late));
    const laterCount = (await store.scan(shopRows)).blobCount;
    expect(laterCount).toBeGreaterThan(heldCount);
    expect((await store.scan(withTwo)).blobCount).toBe(laterCount);
    expect((await store.scan(rows)).blobCount).toBe(laterCount);
    expect(rows.blobCount).toBe(heldCount);
  });

  it("have the results that gave them, as they were at the scan", async () => {
    const openShops = indexOver(heldBlobs, shopRow, ({ link }) => {
      if (link === shut.link || link === late.link) throw new Error("not open");
      return link === open.link ? [open.data] : [];
    });
    const store = await storeHolding(open, shut);
    const rows = await store.scan(openShops);
    await store.write(batchOf(late));
    const successes: (readonly Link<unknown>[])[] = [];
    for await (const { data } of await store.scan(rows.results.rowsOf(successSchema)))
      successes.push([data.input.link, data.output.link]);
    expect(successes).toEqual([[open.link, ...(await rowLinksIn(store, rows))]]);
    expect(await failuresOf(store, rows)).toEqual([{ input: shut.link, error: "not open" }]);
    expect(await failuresOf(store, openShops)).toEqual([
      { input: shut.link, error: "not open" },
      { input: late.link, error: "not open" },
    ]);
  });

  it("are read by an index made over them with a function", async () => {
    const named = schema("Named", { name: string() });
    const store = await storeHolding(open, shut);
    const rows = await store.scan(shopRows);
    await store.write(batchOf(late));
    const names = indexOver(rows, named, ({ link }) => [
      { name: link === encodeObject(shopRow, open.data).link ? "open" : "other" },
    ]);
    expect(await namesIn(store, names)).toEqual(["open", "other"]);
  });

  it("have no definition, where the index scanned has one", async () => {
    const store = await storeHolding(open);
    expect(shopRows.definition).toBeDefined();
    expectTypeOf(await store.scan(shopRows)).not.toHaveProperty("definition");
  });
});
