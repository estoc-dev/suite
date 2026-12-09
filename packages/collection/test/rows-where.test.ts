import {
  type EncodedObject,
  encodeObject,
  encodeSchema,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  rootSchema,
  type ValueMap,
} from "@estoc/object";
import { array, boolean, integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { describe, expect, expectTypeOf, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  CollectionQueryable,
  heldBlobs,
  heldObjectsOf,
  type Index,
  indexOver,
  memberObjectOf,
  successSchema,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf, functionGiving, functionsMade, indexOverRows } from "./objects.ts";

const place = schema("Place", { city: string() });
const fields = { name: string(), count: integer(), isOpen: boolean(), home: link(), tags: array(string()) };
const shop = schema("Shop", fields);
const shopRow = schema("Shop Row", fields);
const schemas = [place, shop].flatMap(({ blobs }) => blobs);

const member = memberObjectOf(shop);
const shopRows = heldBlobs.rowsTaking(shopRow, {
  name: member.field("name"),
  count: member.field("count"),
  isOpen: member.field("isOpen"),
  home: member.field("home"),
  tags: member.field("tags"),
});

const lisbon = encodeObject(place, { city: "Lisbon" });
const porto = encodeObject(place, { city: "Porto" });
const open = encodeObject(shop, { name: "open", count: 2, isOpen: true, home: new LinkValue(lisbon.link), tags: [] });
const shut = encodeObject(shop, { name: "shut", count: 3, isOpen: false, home: new LinkValue(porto.link), tags: [] });
const late = encodeObject(shop, { name: "late", count: 2, isOpen: false, home: new LinkValue(porto.link), tags: [] });

const batchOf = (...objects: readonly EncodedObject[]) => ({
  roots: objects.map(({ link }) => link),
  blobs: [...objects.map(({ bytes }) => bytes), lisbon.bytes, porto.bytes, ...schemas],
});

async function queryableHolding(
  objects: readonly EncodedObject[],
  backend = new BlobsBackend(memoryDatabase()),
): Promise<CollectionQueryable> {
  const queryable = new CollectionQueryable(new Store(backend), functionsMade());
  await queryable.store.commit(batchOf(...objects));
  return queryable;
}

async function rowsOf<F extends ValueMap>(rows: AsyncIterable<EncodedObject<F>>): Promise<EncodedObject<F>[]> {
  const listed: EncodedObject<F>[] = [];
  for await (const row of rows) listed.push(row);
  return listed;
}

const namesIn = async (queryable: CollectionQueryable, index: UniformCollection<{ readonly name: string }>) =>
  (await rowsOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot()))))
    .map(({ data }) => data.name)
    .sort();

describe("the rows of an index where a field holds a value given", () => {
  it.each([
    ["a string", shopRows.rowsWhere("name", "open")],
    ["an integer", shopRows.rowsWhere("count", 2)],
    ["a boolean", shopRows.rowsWhere("isOpen", true)],
    ["a link, whichever value holds it", shopRows.rowsWhere("home", new LinkValue(lisbon.link))],
  ])("are those that hold it where it is %s, and no other", async (_, index) => {
    const queryable = await queryableHolding([open, shut]);
    expect(
      (await rowsOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(({ data }) => data),
    ).toEqual([open.data]);
    expect(await failuresOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
  });

  it("are rows of the schema of the index read, each with the link it has there", async () => {
    const index = shopRows.rowsWhere("count", 2);
    const queryable = await queryableHolding([open, shut, late]);
    const linksOf = async (rows: UniformCollection<typeof open.data>) =>
      (await rowsOf(rows.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(({ link }) => link);
    const openAndLate = [open, late].map(({ data }) => encodeObject(shopRow, data).link);
    expect((await linksOf(index)).sort()).toEqual(openAndLate.sort());
    expect(await linksOf(shopRows)).toEqual(expect.arrayContaining(openAndLate));
    expect(index.rowSchema).toBe(shopRows.rowSchema);
  });

  it("are those that hold each value where one is asked of the rows where another is held", async () => {
    const queryable = await queryableHolding([open, shut, late]);
    expect(await namesIn(queryable, shopRows.rowsWhere("count", 2).rowsWhere("isOpen", false))).toEqual(["late"]);
  });

  it("are found among the rows kept, with no step taken for a value asked", async () => {
    const backend = new BlobsBackend(memoryDatabase());
    const changeCount = () => runOn(backend.connection, sql`SELECT total_changes() AS changeCount`)[0]?.changeCount;
    const queryable = await queryableHolding([open, shut, late], backend);
    await rowsOf(shopRows.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    const changeCountOnceRead = changeCount();
    expect(await namesIn(queryable, shopRows.rowsWhere("count", 2))).toEqual(["late", "open"]);
    expect(await namesIn(queryable, shopRows.rowsWhere("count", 3).rowsWhere("isOpen", false))).toEqual(["shut"]);
    expect(changeCount()).toBe(changeCountOnceRead);
  });

  it("are read by an index over them, which is given those rows and no other", async () => {
    const named = schema("Named", { name: string() });
    const namesOfTwo = indexOverRows(shopRows.rowsWhere("count", 2), named, ({ data: { name } }) => [{ name }]);
    const queryable = await queryableHolding([open, shut, late]);
    expect(await namesIn(queryable, namesOfTwo)).toEqual(["late", "open"]);
  });

  it("are put together with other rows of the index, each row once, as a collection that has no definition", async () => {
    const queryable = await queryableHolding([open, shut, late]);
    const union = shopRows.rowsWhere("count", 2).union(shopRows.rowsWhere("isOpen", false));
    expect(await namesIn(queryable, union)).toEqual(["late", "open", "shut"]);
    expect(await union.boundTo(queryable.collectionOf(await queryable.store.snapshot())).memberCount()).toBe(3);
    expect(await namesIn(queryable, shopRows.union(shopRows.rowsWhere("count", 2)))).toEqual(["late", "open", "shut"]);
    expectTypeOf(shopRows.union(shopRows.rowsWhere("count", 2))).not.toHaveProperty("definition");
  });

  it("have the results of the rows they are selected among, a failure that gave no row among them", async () => {
    const named = schema("Named", { name: string() });
    const namesButShut = indexOverRows(shopRows, named, ({ data: { name } }) => {
      if (name === "shut") throw new Error("shut");
      return [{ name }];
    });
    const queryable = await queryableHolding([open, shut]);
    const failures = await failuresOf(
      namesButShut.rowsWhere("name", "open").boundTo(queryable.collectionOf(await queryable.store.snapshot())),
    );
    expect(failures.map(({ error }) => error)).toEqual(["shut"]);
    expect(failures).toEqual(
      await failuresOf(namesButShut.boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
    );
  });

  it("are none where two values are asked of one field, and that is no failure", async () => {
    const queryable = await queryableHolding([open, shut]);
    const neither = shopRows.rowsWhere("name", "open").rowsWhere("name", "shut");
    expect(await rowsOf(neither.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
    expect(await failuresOf(neither.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
  });

  it("are none of a row that leaves the field out", async () => {
    const noted = schema("Noted", { name: string(), note: optional(string()) });
    const notedShops = indexOverRows(shopRows, noted, ({ data: { name, isOpen } }) => [
      isOpen ? { name } : { name, note: "back soon" },
    ]);
    const queryable = await queryableHolding([open, shut]);
    expect(await namesIn(queryable, notedShops.rowsWhere("note", "back soon"))).toEqual(["shut"]);
  });

  it("hold in a later snapshot those of what was written since", async () => {
    const index = shopRows.rowsWhere("count", 2);
    const queryable = await queryableHolding([open, shut]);
    expect(await namesIn(queryable, index)).toEqual(["open"]);
    await queryable.store.commit(batchOf(late));
    expect(await namesIn(queryable, index)).toEqual(["late", "open"]);
  });

  it("have no definition, where the index read has one", () => {
    expect(shopRows.definition).toBeDefined();
    expectTypeOf(shopRows.rowsWhere("name", "open")).not.toHaveProperty("definition");
  });

  it("are refused where the rows have no such field", () => {
    // why: the compiler takes a name typed as a string where the fields of the rows are not said.
    const rowsOfAny: Index<Record<string, string>> = indexOver(
      shopRows,
      functionGiving(schema("Named", { name: string() }), () => []),
    );
    expect(() => rowsOfAny.rowsWhere("nmae", "open")).toThrow("a row of Named has no field nmae");
  });

  it("are refused where the field is not a link, a string, an integer or a boolean", () => {
    // @ts-expect-error: an array is not compared.
    expect(() => shopRows.rowsWhere("tags", [])).toThrow(
      "a row of Shop Row holds array of string under tags, and what is compared is a link, a string, an integer or a boolean",
    );
  });

  it("are refused where the value is of another type than the field", () => {
    // @ts-expect-error: an integer is not the string that the rows hold.
    expect(() => shopRows.rowsWhere("name", 2)).toThrow(
      "a row of Shop Row holds string under name, and the value given is not one",
    );
    expect(() => shopRows.rowsWhere("count", 1.5)).toThrow(
      "a row of Shop Row holds integer under count, and the value given is a number that no object holds",
    );
  });

  it("are refused where the string given holds a lone surrogate, and are not those that hold U+FFFD", async () => {
    const [whole, replaced] = ["\u{1F600}", "\uFFFD"];
    const queryable = await queryableHolding(
      [whole, replaced].map((name) => encodeObject(shop, { ...open.data, name })),
    );
    expect(() => shopRows.rowsWhere("name", whole.slice(0, 1))).toThrow(
      "a row of Shop Row holds string under name, and the value given holds a lone surrogate, which no string of an object does",
    );
    expect(await namesIn(queryable, shopRows.rowsWhere("name", replaced))).toEqual([replaced]);
    expect(await namesIn(queryable, shopRows.rowsWhere("name", whole))).toEqual([whole]);
  });

  it("are those that hold each of the values, where sixty-four are asked one after another", async () => {
    const names = Array.from({ length: 64 }, (_, at) => `field${at}`);
    const wide = schema("Wide", Object.fromEntries(names.map((name) => [name, integer()])));
    const holding = (last: number) =>
      encodeObject(wide, Object.fromEntries(names.map((name, at) => [name, at === 63 ? last : 0])));
    const [selected, other] = [holding(1), holding(2)];
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())));
    await queryable.store.commit({
      roots: [selected.link, other.link],
      blobs: [selected.bytes, other.bytes, ...wide.blobs],
    });
    const rows = names.reduce(
      (among, name, at) => among.rowsWhere(name, at === 63 ? 1 : 0),
      heldBlobs.rowsOf(wide) as UniformCollection<Record<string, number>>,
    );
    expect(
      (await rowsOf(rows.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(({ link }) => link),
    ).toEqual([selected.link]);
  });
});

describe("the objects of a schema among the blobs held", () => {
  const named = schema("Named", { name: string() });
  const shopNames = heldObjectsOf(shop).rowsTaking(named, { name: member.field("name") });
  const held = schema("Held", { object: link() });
  const heldShops = indexOver(
    heldObjectsOf(shop),
    functionGiving(held, ({ link }) => [{ object: new LinkValue(link) }]),
  );
  const heldShopLinksIn = async (queryable: CollectionQueryable) =>
    (await rowsOf(heldShops.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(
      ({ data }) => data.object.link,
    );
  const image = new TextEncoder().encode("an image");

  it("are those that name the schema, recorded or not, and no other blob", async () => {
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
    await queryable.store.commit({ statements: [open.link], blobs: batchOf(open).blobs });
    await queryable.store.commit({ roots: [shut.link, linkOf(image)], blobs: [...batchOf(shut).blobs, image] });
    expect((await heldShopLinksIn(queryable)).sort()).toEqual([open.link, shut.link].sort());
    expect(await namesIn(queryable, shopNames)).toEqual(["open", "shut"]);
  });

  it("hold one that names the schema and does not fit it, which an index that takes it as the schema holds no row of", async () => {
    const misfit = objectFormat.encode(new ObjectValue(shop.link, { name: "misfit" }));
    const queryable = await queryableHolding([open]);
    await queryable.store.commit({ roots: [linkOf(misfit)], blobs: [misfit] });
    expect(await namesIn(queryable, shopNames)).toEqual(["open"]);
    expect(await failuresOf(shopNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
    expect(await heldShopLinksIn(queryable)).toContain(linkOf(misfit));
  });
});

describe("the blobs of a collection that are objects of a schema, as rows", () => {
  const noted = schema("Noted", { name: string(), note: optional(string()) });
  const [bare, away] = [
    encodeObject(noted, { name: "bare" }),
    encodeObject(noted, { name: "away", note: "back soon" }),
  ];
  const misfit = objectFormat.encode(new ObjectValue(noted.link, { name: "misfit", note: 1 }));
  const image = new TextEncoder().encode("an image");

  async function queryableHoldingNoted(): Promise<CollectionQueryable> {
    const queryable = await queryableHolding([open]);
    await queryable.store.commit({
      roots: [bare.link, away.link, linkOf(misfit), linkOf(image)],
      blobs: [bare.bytes, away.bytes, misfit, image, ...noted.blobs],
    });
    return queryable;
  }

  it("are each one with the link it has there, one that leaves out a field that may be left out among them", async () => {
    const queryable = await queryableHoldingNoted();
    const rows = await rowsOf(
      heldBlobs.rowsOf(noted).boundTo(queryable.collectionOf(await queryable.store.snapshot())),
    );
    expect(rows.map(({ link }) => link).sort()).toEqual([bare.link, away.link].sort());
    expect(rows.map(({ data }) => data)).toEqual(expect.arrayContaining([bare.data, away.data]));
  });

  it("are, of the schema that schemas are written to, the one written to itself and one that names it by link, each with its own link", async () => {
    const named = encodeSchema(rootSchema.document);
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())));
    await queryable.store.commit({ roots: [rootSchema.link, named.link], blobs: named.blobs });
    const schemas = heldBlobs.rowsOf(rootSchema);
    const held = [rootSchema.link, named.link].sort();
    expect(
      (await rowsOf(schemas.boundTo(queryable.collectionOf(await queryable.store.snapshot()))))
        .map(({ link }) => link)
        .sort(),
    ).toEqual(held);
    const successes = await rowsOf(
      schemas.results.rowsOf(successSchema).boundTo(queryable.collectionOf(await queryable.store.snapshot())),
    );
    expect(successes.map(({ data }) => [data.input.link, data.output.link]).sort()).toEqual(
      held.map((link) => [link, link]),
    );
  });

  it("are none of one that names the schema and does not fit it, which is no failure", async () => {
    const queryable = await queryableHoldingNoted();
    expect(await namesIn(queryable, heldBlobs.rowsOf(noted))).not.toContain("misfit");
    expect(
      await failuresOf(heldBlobs.rowsOf(noted).boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
    ).toEqual([]);
  });

  it("have the fields of the schema, and no definition", () => {
    expectTypeOf(heldBlobs.rowsOf(noted)).toEqualTypeOf<UniformCollection<typeof bare.data>>();
    expect(heldBlobs.rowsOf(noted)).not.toHaveProperty("definition");
  });

  it("are selected by what a field holds", async () => {
    const queryable = await queryableHoldingNoted();
    expect(await namesIn(queryable, heldBlobs.rowsOf(noted).rowsWhere("note", "back soon"))).toEqual(["away"]);
  });

  it("are none of the rows of a collection of another schema", async () => {
    const queryable = await queryableHoldingNoted();
    expect(await namesIn(queryable, shopRows)).toEqual(["open"]);
    expect(await namesIn(queryable, shopRows.rowsOf(shop))).toEqual([]);
    expect(await namesIn(queryable, shopRows.rowsOf(shopRow))).toEqual(["open"]);
  });
});
