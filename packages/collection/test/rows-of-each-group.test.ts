import { type EncodedObject, encodeObject, LinkValue } from "@estoc/object";
import { NamedFunction } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { ascending, CollectionQueryable, heldBlobs, type Source } from "../src/index.ts";
import { functionOverObjects, functionsMade } from "./objects.ts";

const place = schema("Place", { city: string() });
const shop = schema("Shop", { name: string(), count: integer(), home: link() });
const places = heldBlobs.rowsOf(place);
const shops = heldBlobs.rowsOf(shop);

const lisbon = encodeObject(place, { city: "Lisbon" });
const porto = encodeObject(place, { city: "Porto" });
const shopNamed = (name: string, count: number, home: EncodedObject) =>
  encodeObject(shop, { name, count, home: new LinkValue(home.link) });
const open = shopNamed("open", 2, lisbon);
const shut = shopNamed("shut", 3, porto);
const late = shopNamed("late", 2, porto);

const shout = schema("Shout", { city: string() });
const shoutOfPlace = functionOverObjects(place, shout, ({ data }) => [{ city: data.city.toUpperCase() }]);

async function sourceHolding(...objects: readonly EncodedObject[]): Promise<Source> {
  const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
  await queryable.store.commit({
    roots: objects.map(({ link }) => link),
    blobs: [...objects.map(({ bytes }) => bytes), ...place.blobs, ...shop.blobs],
  });
  return queryable.sourceAt(await queryable.store.snapshot());
}

const sortedLinksOf = (rows: readonly EncodedObject[]) => rows.map(({ link }) => link).toSorted();

describe("the rows given of each group that a collection queryable reads", () => {
  it("are those a function gives of what the rows of a group link to", async () => {
    const source = await sourceHolding(open, shut, late, lisbon, porto);
    const shouts = shops
      .groupedBy("count")
      .rowsOfEachGroup((group) => group.linksAt("home").rowsOfFunction(shoutOfPlace));
    expect((await source.rowsOf(shouts)).map(({ data }) => data.city).toSorted()).toEqual(["LISBON", "PORTO"]);
    expect(await source.memberCountOf(shouts)).toBe(2);
  });

  it("are, of rows that read none of the group, those rows where there is a group, and none where there is not", async () => {
    const placesOfEach = shops.groupedBy("home").rowsOfEachGroup(() => places);
    const withOthers = shops.groupedBy("home").rowsOfEachGroup((group) => group.union(shops.rowsWhere("count", 3)));

    const source = await sourceHolding(open, late, shut, lisbon, porto);
    expect(sortedLinksOf(await source.rowsOf(placesOfEach))).toEqual(sortedLinksOf([lisbon, porto]));
    expect(sortedLinksOf(await source.rowsOf(withOthers))).toEqual(sortedLinksOf([open, late, shut]));
    expect(await (await sourceHolding(lisbon, porto)).rowsOf(placesOfEach)).toEqual([]);
  });

  it("are members as other rows are, in no order that is told", async () => {
    const source = await sourceHolding(open, shut, late, lisbon, porto);
    const firstOfEach = shops
      .groupedBy("home")
      .rowsOfEachGroup((group) => group.orderedBy(ascending("name")).rowsWithin("index", 0, 1));
    expect((await source.membersOf(firstOfEach.linksAt("row"))).toSorted()).toEqual(sortedLinksOf([open, late]));
    expect((await source.rowsInOrderOf(firstOfEach.orderedBy(ascending("row")))).map(({ data }) => data.index)).toEqual(
      [0, 0],
    );
  });

  it("are monotone where the rows grouped and what is given of a group both are", () => {
    const grouped = shops.groupedBy("home");
    const firstShops = shops.orderedBy(ascending("name")).rowsWithin("index", 0, 1).linksAt("row").rowsOf(shop);
    expect(grouped.rowsOfEachGroup((group) => group.rowsWhere("count", 2)).isMonotone).toBe(true);
    expect(grouped.rowsOfEachGroup((group) => group.linksAt("home").rowsOf(place)).isMonotone).toBe(true);
    expect(grouped.rowsOfEachGroup(() => places).isMonotone).toBe(true);
    expect(grouped.rowsOfEachGroup((group) => group.orderedBy(ascending("name"))).isMonotone).toBe(false);
    expect(firstShops.groupedBy("home").rowsOfEachGroup(() => places).isMonotone).toBe(false);
  });

  it("are none once the rows grouped are, where they read none of the group", async () => {
    const firstShops = shops.orderedBy(ascending("name")).rowsWithin("index", 0, 1).linksAt("row").rowsOf(shop);
    const placesWhereFirstIsShut = firstShops
      .rowsWhere("name", "shut")
      .groupedBy("home")
      .rowsOfEachGroup(() => places);
    expect(await (await sourceHolding(shut, porto)).memberCountOf(placesWhereFirstIsShut)).toBe(1);
    expect(await (await sourceHolding(shut, porto, open, lisbon)).memberCountOf(placesWhereFirstIsShut)).toBe(0);
  });

  it("are refused of a function that the table of functions lacks, whether or not there is a group", async () => {
    const lacking = new NamedFunction(crypto.randomUUID(), "lacking", shout, () => []);
    const shouts = shops.groupedBy("count").rowsOfEachGroup((group) => group.linksAt("home").rowsOfFunction(lacking));
    const refusal = `rows of Shout are given by the function named ${lacking.name}, and the table of functions holds none`;

    for (const source of [await sourceHolding(), await sourceHolding(open, lisbon)]) {
      await expect(source.rowsOf(shouts)).rejects.toThrow(refusal);
      await expect(source.memberCountOf(shouts)).rejects.toThrow(refusal);
      await expect(source.membersOf(shouts)).rejects.toThrow(refusal);
    }
  });
});
