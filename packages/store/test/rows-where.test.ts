import {
  decodeSchema,
  type EncodedObject,
  encodeObject,
  encodeSchema,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  rootSchema,
  type ValueMap,
} from "@estoc/object";
import { array, boolean, integer, link, optional, schema, string } from "@estoc/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  anyMemberObject,
  type Collection,
  heldBlobs,
  heldObjectsOf,
  type Index,
  indexOver,
  memberObjectOf,
  SqliteBackend,
  Store,
  successSchema,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf, indexOverRows } from "./objects.ts";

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

async function storeHolding(objects: readonly EncodedObject[], backend = new SqliteBackend()): Promise<Store> {
  const store = new Store(backend);
  await store.write(batchOf(...objects));
  return store;
}

async function rowsOf<F extends ValueMap>(rows: AsyncIterable<EncodedObject<F>>): Promise<EncodedObject<F>[]> {
  const listed: EncodedObject<F>[] = [];
  for await (const row of rows) listed.push(row);
  return listed;
}

const namesIn = async (store: Pick<Store, "snapshot">, index: UniformCollection<{ readonly name: string }>) =>
  (await rowsOf(index.boundTo(await store.snapshot()))).map(({ data }) => data.name).sort();

describe("the rows of an index where a field holds a value given", () => {
  it.each([
    ["a string", shopRows.rowsWhere("name", "open")],
    ["an integer", shopRows.rowsWhere("count", 2)],
    ["a boolean", shopRows.rowsWhere("isOpen", true)],
    ["a link, whichever value holds it", shopRows.rowsWhere("home", new LinkValue(lisbon.link))],
  ])("are those that hold it where it is %s, and no other", async (_, index) => {
    const store = await storeHolding([open, shut]);
    expect((await rowsOf(index.boundTo(await store.snapshot()))).map(({ data }) => data)).toEqual([open.data]);
    expect(await failuresOf(index.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("are rows of the schema of the index read, each with the link it has there", async () => {
    const index = shopRows.rowsWhere("count", 2);
    const store = await storeHolding([open, shut, late]);
    const linksOf = async (rows: UniformCollection<typeof open.data>) =>
      (await rowsOf(rows.boundTo(await store.snapshot()))).map(({ link }) => link);
    const openAndLate = [open, late].map(({ data }) => encodeObject(shopRow, data).link);
    expect((await linksOf(index)).sort()).toEqual(openAndLate.sort());
    expect(await linksOf(shopRows)).toEqual(expect.arrayContaining(openAndLate));
    expect(index.rowSchema).toBe(shopRows.rowSchema);
  });

  it("are those that hold each value where one is asked of the rows where another is held", async () => {
    const store = await storeHolding([open, shut, late]);
    expect(await namesIn(store, shopRows.rowsWhere("count", 2).rowsWhere("isOpen", false))).toEqual(["late"]);
  });

  it("are found among the rows kept, with no step taken for a value asked", async () => {
    const inputsOfStepsKept: Link<unknown>[] = [];
    const backend = new (class extends SqliteBackend {
      override keep(...kept: Parameters<SqliteBackend["keep"]>) {
        inputsOfStepsKept.push(kept[1]);
        return super.keep(...kept);
      }
    })();
    const store = await storeHolding([open, shut, late], backend);
    await rowsOf(shopRows.boundTo(await store.snapshot()));
    const stepCount = inputsOfStepsKept.length;
    expect(await namesIn(store, shopRows.rowsWhere("count", 2))).toEqual(["late", "open"]);
    expect(await namesIn(store, shopRows.rowsWhere("count", 3).rowsWhere("isOpen", false))).toEqual(["shut"]);
    expect(inputsOfStepsKept).toHaveLength(stepCount);
  });

  it("are read by an index over them, which is given those rows and no other", async () => {
    const named = schema("Named", { name: string() });
    const namesOfTwo = indexOverRows(shopRows.rowsWhere("count", 2), named, ({ data: { name } }) => [{ name }]);
    const store = await storeHolding([open, shut, late]);
    expect(await namesIn(store, namesOfTwo)).toEqual(["late", "open"]);
  });

  it("are put together with other rows of the index, each row once, as a collection that has no definition", async () => {
    const store = await storeHolding([open, shut, late]);
    const union = shopRows.rowsWhere("count", 2).union(shopRows.rowsWhere("isOpen", false));
    expect(await namesIn(store, union)).toEqual(["late", "open", "shut"]);
    expect(await union.boundTo(await store.snapshot()).memberCount()).toBe(3);
    expect(await namesIn(store, shopRows.union(shopRows.rowsWhere("count", 2)))).toEqual(["late", "open", "shut"]);
    expectTypeOf(shopRows.union(shopRows.rowsWhere("count", 2))).not.toHaveProperty("definition");
  });

  it("have the results of the rows they are selected among, a failure that gave no row among them", async () => {
    const named = schema("Named", { name: string() });
    const namesButShut = indexOverRows(shopRows, named, ({ data: { name } }) => {
      if (name === "shut") throw new Error("shut");
      return [{ name }];
    });
    const store = await storeHolding([open, shut]);
    const failures = await failuresOf(namesButShut.rowsWhere("name", "open").boundTo(await store.snapshot()));
    expect(failures.map(({ error }) => error)).toEqual(["shut"]);
    expect(failures).toEqual(await failuresOf(namesButShut.boundTo(await store.snapshot())));
  });

  it("are none where two values are asked of one field, and that is no failure", async () => {
    const store = await storeHolding([open, shut]);
    const neither = shopRows.rowsWhere("name", "open").rowsWhere("name", "shut");
    expect(await rowsOf(neither.boundTo(await store.snapshot()))).toEqual([]);
    expect(await failuresOf(neither.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("are none of a row that leaves the field out", async () => {
    const noted = schema("Noted", { name: string(), note: optional(string()) });
    const notedShops = indexOverRows(shopRows, noted, ({ data: { name, isOpen } }) => [
      isOpen ? { name } : { name, note: "back soon" },
    ]);
    const store = await storeHolding([open, shut]);
    expect(await namesIn(store, notedShops.rowsWhere("note", "back soon"))).toEqual(["shut"]);
  });

  it("hold in a later snapshot those of what was written since", async () => {
    const index = shopRows.rowsWhere("count", 2);
    const store = await storeHolding([open, shut]);
    expect(await namesIn(store, index)).toEqual(["open"]);
    await store.write(batchOf(late));
    expect(await namesIn(store, index)).toEqual(["late", "open"]);
  });

  it("have no definition, where the index read has one", () => {
    expect(shopRows.definition).toBeDefined();
    expectTypeOf(shopRows.rowsWhere("name", "open")).not.toHaveProperty("definition");
  });

  it("are refused where the rows have no such field", () => {
    // The compiler takes a name typed as a string where the fields of the rows are not said.
    const rowsOfAny: Index<Record<string, string>> = indexOver(
      shopRows,
      schema("Named", { name: string() }),
      "no names",
      () => [],
    );
    expect(() => rowsOfAny.rowsWhere("nmae", "open")).toThrow(
      "the path compared takes the field nmae, which Named has not",
    );
  });

  it("are refused where the field is not a link, a string, an integer or a boolean", () => {
    // @ts-expect-error An array is not compared.
    expect(() => shopRows.rowsWhere("tags", [])).toThrow(
      "the path compared gives array of string, and what is compared is a link, a string, an integer or a boolean",
    );
  });

  it("are refused where the value is of another type than the field", () => {
    // @ts-expect-error An integer is not the string that the rows hold.
    expect(() => shopRows.rowsWhere("name", 2)).toThrow(
      "the path compared gives string, and the value given is not one",
    );
    expect(() => shopRows.rowsWhere("count", 1.5)).toThrow(
      "the path compared gives integer, and the value given is not one",
    );
  });

  it("are refused where the string given holds a lone surrogate, and are not those that hold U+FFFD", async () => {
    const [whole, replaced] = ["\u{1F600}", "\uFFFD"];
    const store = await storeHolding([whole, replaced].map((name) => encodeObject(shop, { ...open.data, name })));
    expect(() => shopRows.rowsWhere("name", whole.slice(0, 1))).toThrow(
      "the path compared gives string, and the value given holds a lone surrogate, which no string of an object does",
    );
    expect(await namesIn(store, shopRows.rowsWhere("name", replaced))).toEqual([replaced]);
    expect(await namesIn(store, shopRows.rowsWhere("name", whole))).toEqual([whole]);
  });

  it("are those that hold each of the values, where sixty-four are asked one after another", async () => {
    const names = Array.from({ length: 64 }, (_, at) => `field${at}`);
    const wide = schema("Wide", Object.fromEntries(names.map((name) => [name, integer()])));
    const holding = (last: number) =>
      encodeObject(wide, Object.fromEntries(names.map((name, at) => [name, at === 63 ? last : 0])));
    const [selected, other] = [holding(1), holding(2)];
    const store = new Store(new SqliteBackend());
    await store.write({ roots: [selected.link, other.link], blobs: [selected.bytes, other.bytes, ...wide.blobs] });
    const rows = names.reduce(
      (among, name, at) => among.rowsWhere(name, at === 63 ? 1 : 0),
      heldBlobs.rowsOf(wide) as UniformCollection<Record<string, number>>,
    );
    expect((await rowsOf(rows.boundTo(await store.snapshot()))).map(({ link }) => link)).toEqual([selected.link]);
  });
});

describe("the blobs of a collection that a path takes a value given of", () => {
  const held = schema("Held", { blob: link() });
  const linksIn = async (store: Store, collection: Collection) => {
    const rows = indexOver(collection, held, "held blobs", ({ link }) => [{ blob: new LinkValue(link) }]).boundTo(
      await store.snapshot(),
    );
    return (await rowsOf(rows)).map(({ data }) => data.blob.link).sort();
  };
  const image = new TextEncoder().encode("an image");
  const noted = schema("Noted", { name: string(), note: optional(string()) });

  it("are the objects that name a schema, where the path takes the schema of any object", async () => {
    const store = await storeHolding([open, shut]);
    await store.write({ roots: [linkOf(image)], blobs: [image] });
    const shops = heldBlobs.membersWhere(anyMemberObject.schema, new LinkValue(shop.link));
    expect(await linksIn(store, shops)).toEqual([open.link, shut.link].sort());
  });

  it("are those of the schema that the path takes a field of which hold the value, and no other blob", async () => {
    const store = await storeHolding([open, shut, late]);
    await store.write({ roots: [linkOf(image)], blobs: [image] });
    const withTwo = heldBlobs.membersWhere(member.field("count"), 2);
    expect(await linksIn(store, withTwo)).toEqual([open.link, late.link].sort());
  });

  it("are none of an object that leaves the field out", async () => {
    const [bare, away] = [
      encodeObject(noted, { name: "bare" }),
      encodeObject(noted, { name: "away", note: "back soon" }),
    ];
    const store = new Store(new SqliteBackend());
    await store.write({ roots: [bare.link, away.link], blobs: [bare.bytes, away.bytes, ...noted.blobs] });
    const backSoon = heldBlobs.membersWhere(memberObjectOf(noted).field("note"), "back soon");
    expect(await linksIn(store, backSoon)).toEqual([away.link]);
  });

  it("are the rows that `rowsWhere` gives, where the path takes a field of the rows of an index", async () => {
    const store = await storeHolding([open, shut, late]);
    const links = await linksIn(store, shopRows.membersWhere(memberObjectOf(shopRow).field("count"), 2));
    const rows = await rowsOf(shopRows.rowsWhere("count", 2).boundTo(await store.snapshot()));
    expect(links).toEqual(rows.map(({ link }) => link).sort());
    expect(links).toHaveLength(2);
  });

  it("are read by an index that takes paths of them", async () => {
    const named = schema("Named", { name: string() });
    const namesOfTwo = heldBlobs
      .membersWhere(member.field("count"), 2)
      .rowsTaking(named, { name: member.field("name") });
    const store = await storeHolding([open, shut, late]);
    expect(await namesIn(store, namesOfTwo)).toEqual(["late", "open"]);
  });

  it("hold in a later snapshot those of what was written since", async () => {
    const withTwo = heldBlobs.membersWhere(member.field("count"), 2);
    const store = await storeHolding([open, shut]);
    expect(await linksIn(store, withTwo)).toEqual([open.link]);
    await store.write(batchOf(late));
    expect(await linksIn(store, withTwo)).toEqual([open.link, late.link].sort());
  });

  it("are none of one that names the schema that the path takes it as and does not fit it, though it holds the value", async () => {
    const misfit = objectFormat.encode(new ObjectValue(shop.link, { name: "open" }));
    const store = await storeHolding([open]);
    await store.write({ roots: [linkOf(misfit)], blobs: [misfit] });
    expect(await linksIn(store, heldBlobs.membersWhere(member.field("name"), "open"))).toEqual([open.link]);
  });

  it("are the object that a link given is of, whatever the link is said to link to", async () => {
    const store = await storeHolding([open]);
    const shopSchema = heldBlobs.membersWhere(anyMemberObject.link, new LinkValue(shop.link));
    expect(await linksIn(store, shopSchema)).toEqual([shop.link]);
  });

  it("are refused where the string given holds a lone surrogate", () => {
    expect(() => heldBlobs.membersWhere(member.field("name"), "\ud83d")).toThrow(
      "the path compared gives string, and the value given holds a lone surrogate, which no string of an object does",
    );
  });

  it("are refused where the value is of another type than the path takes", () => {
    // @ts-expect-error A string is not the link that the path takes.
    expect(() => heldBlobs.membersWhere(anyMemberObject.link, "open")).toThrow(
      "the path compared gives link, and the value given is not one",
    );
  });
});

describe("the objects of a schema among the blobs held", () => {
  const named = schema("Named", { name: string() });
  const shopNames = heldObjectsOf(shop).rowsTaking(named, { name: member.field("name") });
  const held = schema("Held", { object: link() });
  const heldShops = indexOver(heldObjectsOf(shop), held, "held shops", ({ link }) => [{ object: new LinkValue(link) }]);
  const heldShopLinksIn = async (store: Store) =>
    (await rowsOf(heldShops.boundTo(await store.snapshot()))).map(({ data }) => data.object.link);
  const image = new TextEncoder().encode("an image");

  it("are those that name the schema, recorded or not, and no other blob", async () => {
    const store = new Store(new SqliteBackend());
    await store.record({ statements: [open.link], blobs: batchOf(open).blobs });
    await store.write({ roots: [shut.link, linkOf(image)], blobs: [...batchOf(shut).blobs, image] });
    expect((await heldShopLinksIn(store)).sort()).toEqual([open.link, shut.link].sort());
    expect(await namesIn(store, shopNames)).toEqual(["open", "shut"]);
  });

  it("hold one that names the schema and does not fit it, which an index that takes it as the schema holds no row of", async () => {
    const misfit = objectFormat.encode(new ObjectValue(shop.link, { name: "misfit" }));
    const store = await storeHolding([open]);
    await store.write({ roots: [linkOf(misfit)], blobs: [misfit] });
    expect(await namesIn(store, shopNames)).toEqual(["open"]);
    expect(await failuresOf(shopNames.boundTo(await store.snapshot()))).toEqual([]);
    expect(await heldShopLinksIn(store)).toContain(linkOf(misfit));
  });

  it("are one collection for one schema, whichever object holds the schema", () => {
    expect(heldObjectsOf(decodeSchema(shop.bytes))).toBe(heldObjectsOf(shop));
    expect(heldObjectsOf(place)).not.toBe(heldObjectsOf(shop));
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

  async function storeHoldingNoted(): Promise<Store> {
    const store = await storeHolding([open]);
    await store.write({
      roots: [bare.link, away.link, linkOf(misfit), linkOf(image)],
      blobs: [bare.bytes, away.bytes, misfit, image, ...noted.blobs],
    });
    return store;
  }

  it("are each one with the link it has there, one that leaves out a field that may be left out among them", async () => {
    const rows = await rowsOf(heldBlobs.rowsOf(noted).boundTo(await (await storeHoldingNoted()).snapshot()));
    expect(rows.map(({ link }) => link).sort()).toEqual([bare.link, away.link].sort());
    expect(rows.map(({ data }) => data)).toEqual(expect.arrayContaining([bare.data, away.data]));
  });

  it("are, of the schema that schemas are written to, the one written to itself and one that names it by link, each with its own link", async () => {
    const named = encodeSchema(rootSchema.document);
    const store = new Store(new SqliteBackend());
    await store.write({ roots: [rootSchema.link, named.link], blobs: named.blobs });
    const schemas = heldBlobs.rowsOf(rootSchema);
    const held = [rootSchema.link, named.link].sort();
    expect((await rowsOf(schemas.boundTo(await store.snapshot()))).map(({ link }) => link).sort()).toEqual(held);
    const successes = await rowsOf(schemas.results.rowsOf(successSchema).boundTo(await store.snapshot()));
    expect(successes.map(({ data }) => [data.input.link, data.output.link]).sort()).toEqual(
      held.map((link) => [link, link]),
    );
  });

  it("are none of one that names the schema and does not fit it, which is no failure", async () => {
    const store = await storeHoldingNoted();
    expect(await namesIn(store, heldBlobs.rowsOf(noted))).not.toContain("misfit");
    expect(await failuresOf(heldBlobs.rowsOf(noted).boundTo(await store.snapshot()))).toEqual([]);
  });

  it("have the fields of the schema, and no definition", () => {
    expectTypeOf(heldBlobs.rowsOf(noted)).toEqualTypeOf<UniformCollection<typeof bare.data>>();
    expect(heldBlobs.rowsOf(noted)).not.toHaveProperty("definition");
  });

  it("are selected by what a field holds", async () => {
    const store = await storeHoldingNoted();
    expect(await namesIn(store, heldBlobs.rowsOf(noted).rowsWhere("note", "back soon"))).toEqual(["away"]);
  });

  it("are none of the rows of a collection of another schema", async () => {
    const store = await storeHoldingNoted();
    expect(await namesIn(store, shopRows)).toEqual(["open"]);
    expect(await namesIn(store, shopRows.rowsOf(shop))).toEqual([]);
    expect(await namesIn(store, shopRows.rowsOf(shopRow))).toEqual(["open"]);
  });
});
