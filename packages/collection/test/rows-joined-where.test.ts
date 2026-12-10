import { type EncodedObject, encodeObject, LinkValue } from "@estoc/object";
import { entrySchema, leftJoinedEntrySchema } from "@estoc/query";
import { integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, expectTypeOf, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { ascending, CollectionQueryable, heldBlobs, type Source, successSchema } from "../src/index.ts";
import { failuresOf, functionOverObjects, functionsMade } from "./objects.ts";

const place = schema("Place", { city: string() });
const shop = schema("Shop", { name: string(), count: integer(), home: link() });
const places = heldBlobs.rowsOf(place);
const shops = heldBlobs.rowsOf(shop);

const lisbon = encodeObject(place, { city: "Lisbon" });
const porto = encodeObject(place, { city: "Porto" });
const shopNamed = (name: string, count: number, home: EncodedObject) =>
  encodeObject(shop, { name, count, home: new LinkValue(home.link) });
const open = shopNamed("Lisbon", 2, lisbon);
const shut = shopNamed("shut", 3, porto);
const late = shopNamed("PORTO", 2, porto);

const shout = schema("Shout", { city: string() });
const shoutOfPlace = functionOverObjects(place, shout, ({ data }) => {
  if (data.city === "Faro") throw new Error("no shout of Faro");
  return [{ city: data.city.toUpperCase() }];
});
const shouts = places.rowsOfFunction(shoutOfPlace);

const entryOf = (left: EncodedObject, right: EncodedObject) =>
  encodeObject(entrySchema, { left: new LinkValue(left.link), right: new LinkValue(right.link) });

const leftJoinedEntryOf = (left: EncodedObject, right?: EncodedObject) =>
  encodeObject(
    leftJoinedEntrySchema,
    right === undefined
      ? { left: new LinkValue(left.link) }
      : { left: new LinkValue(left.link), right: new LinkValue(right.link) },
  );

async function sourceHolding(...objects: readonly EncodedObject[]): Promise<Source> {
  const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
  await queryable.store.commit({
    roots: objects.map(({ link }) => link),
    blobs: [...objects.map(({ bytes }) => bytes), ...place.blobs, ...shop.blobs],
  });
  return queryable.sourceAt(await queryable.store.snapshot());
}

const sortedLinksOf = (rows: readonly EncodedObject[]) => rows.map(({ link }) => link).toSorted();

describe("rows joined where fields hold the same, read of a source", () => {
  it("are joined of rows that a function gives, on either side, by what each holds", async () => {
    const source = await sourceHolding(open, shut, late, lisbon, porto);
    const shoutedNames = shops.rowsJoinedWhere(shouts).same("name", "city").rows();
    const named = schema("Named", { name: string() });
    const namesOfShouts = shouts
      .rowsJoinedWhere(shops)
      .same("city", "name")
      .rows()
      .rowsTaking(named)
      .fieldAt("name", "right", "name")
      .rows();

    expect(sortedLinksOf(await source.rowsOf(shoutedNames))).toEqual([
      entryOf(late, encodeObject(shout, { city: "PORTO" })).link,
    ]);
    expect((await source.rowsOf(namesOfShouts)).map(({ data }) => data.name)).toEqual(["PORTO"]);
  });

  it("are objects that a source keeps, so the link of each is taken and they are members", async () => {
    const source = await sourceHolding(open, shut, late, lisbon, porto);
    const sameCount = shops.rowsJoinedWhere(shops).same("count", "count").same("home", "home").rows();
    const linked = schema("Linked Entry", { entry: link(), shop: link() });
    const taken = sameCount.rowsTaking(linked).link("entry").field("shop", "left").rows();
    const entries = [open, shut, late].map((each) => entryOf(each, each));

    expect((await source.membersOf(sameCount)).toSorted()).toEqual(sortedLinksOf(entries));
    expect((await source.rowsOf(taken)).map(({ data }) => data.entry.link).toSorted()).toEqual(sortedLinksOf(entries));
    expect(await source.memberCountOf(sameCount.linksAt("right"))).toBe(3);
  });

  it("have no results of their own, and rows taken of them have those of each entry, with none of the rows on either side", async () => {
    const faro = encodeObject(place, { city: "Faro" });
    const source = await sourceHolding(open, late, lisbon, porto, faro);
    const joined = shouts.rowsLeftJoinedWhere(shops).same("city", "name").rows();
    const named = schema("Named Shout", { city: string(), name: optional(string()) });
    const taken = joined.rowsTaking(named).fieldAt("city", "left", "city").fieldAt("name", "right", "name").rows();

    expect(await source.memberCountOf(joined.results)).toBe(0);
    expect(await source.rowsOf(taken)).toHaveLength(2);
    expect(await source.rowsOf(taken.results.rowsOf(successSchema))).toHaveLength(2);
    expect(await failuresOf(source, taken)).toEqual([]);
    expect(await failuresOf(source, shouts)).toEqual([{ input: faro.link, error: "no shout of Faro" }]);
  });

  it("are given, where each row on the left gives an entry, of that row for each group of the rows on the right, also where the left reads none of the group", async () => {
    const source = await sourceHolding(open, shut, late, lisbon, porto);
    const ofEach = shops
      .groupedBy("home")
      .rowsOfEachGroup((group) => shops.rowsLeftJoinedWhere(group).same("count", "count").rows());

    expect(sortedLinksOf(await source.rowsOf(ofEach))).toEqual(
      sortedLinksOf([
        leftJoinedEntryOf(open, open),
        leftJoinedEntryOf(late, open),
        leftJoinedEntryOf(shut),
        leftJoinedEntryOf(open, late),
        leftJoinedEntryOf(late, late),
        leftJoinedEntryOf(shut, shut),
      ]),
    );
  });

  it("are monotone where the rows of both sides are and an entry is given of the rows that hold the same alone", () => {
    const firstShops = shops.orderedBy(ascending("name")).rowsWithin("index", 0, 1).linksAt("row").rowsOf(shop);
    expect(shops.rowsJoinedWhere(shouts).same("name", "city").rows().isMonotone).toBe(true);
    expect(shops.rowsJoinedWhere(firstShops).same("name", "name").rows().isMonotone).toBe(false);
    expect(firstShops.rowsJoinedWhere(shops).same("name", "name").rows().isMonotone).toBe(false);
    expect(shops.rowsLeftJoinedWhere(shouts).same("name", "city").rows().isMonotone).toBe(false);
  });

  it("are declared as the rows of a queryable are: by fields of one type, told one or more, which the types say", () => {
    const sides = shops.rowsJoinedWhere(places);
    // @ts-expect-error no two fields are told yet.
    expect(sides.rows).toBeUndefined();
    // @ts-expect-error a shop holds an integer under `count`.
    expect(() => sides.same("count", "city").rows()).toThrow(
      "a row of Shop holds integer under count and one of Place holds string under city",
    );
    const joined = shops.rowsLeftJoinedWhere(places).same("name", "city").rows();
    expect(joined.rowSchema).toBe(leftJoinedEntrySchema);
    expectTypeOf(joined).not.toHaveProperty("definition");
    // @ts-expect-error an entry may leave out the link of the row on the right.
    expect(() => joined.linksAt("right")).toThrow("a row of Left Joined Entry may hold no link under right");
  });
});
