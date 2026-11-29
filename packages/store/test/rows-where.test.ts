import {
  decodeSchema,
  type EncodedObject,
  encodeObject,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  type ValueMap,
} from "@estoc/object";
import { array, boolean, integer, link, optional, schema, string } from "@estoc/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  anyMemberObject,
  type Backend,
  type Collection,
  heldBlobs,
  heldObjectsOf,
  type Index,
  indexOver,
  MemoryBackend,
  memberObjectOf,
  Store,
  type UniformCollection,
} from "../src/index.ts";
import { indexOverRows } from "./objects.ts";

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

async function storeHolding(objects: readonly EncodedObject[], backend: Backend = new MemoryBackend()): Promise<Store> {
  const store = new Store(backend);
  await store.write(batchOf(...objects));
  return store;
}

async function rowsOf<F extends ValueMap>(rows: AsyncIterable<EncodedObject<F>>): Promise<EncodedObject<F>[]> {
  const listed: EncodedObject<F>[] = [];
  for await (const row of rows) listed.push(row);
  return listed;
}

const namesIn = async (store: Pick<Store, "scan">, index: UniformCollection<{ readonly name: string }>) =>
  (await rowsOf(await store.scan(index))).map(({ data }) => data.name).sort();

describe("the rows of an index where a field holds a value given", () => {
  it.each([
    ["a string", shopRows.rowsWhere("name", "open")],
    ["an integer", shopRows.rowsWhere("count", 2)],
    ["a boolean", shopRows.rowsWhere("isOpen", true)],
    ["a link, whichever value holds it", shopRows.rowsWhere("home", new LinkValue(lisbon.link))],
  ])("are those that hold it where it is %s, and no other", async (_, index) => {
    const store = await storeHolding([open, shut]);
    const rows = await store.scan(index);
    expect((await rowsOf(rows)).map(({ data }) => data)).toEqual([open.data]);
    expect(rows.failures).toEqual([]);
  });

  it("are rows of the schema of the index read, each with the link it has there", async () => {
    const index = shopRows.rowsWhere("count", 2);
    const store = await storeHolding([open, shut, late]);
    const linksOf = async (rows: UniformCollection<typeof open.data>) =>
      (await rowsOf(await store.scan(rows))).map(({ link }) => link);
    const openAndLate = [open, late].map(({ data }) => encodeObject(shopRow, data).link);
    expect((await linksOf(index)).sort()).toEqual(openAndLate.sort());
    expect(await linksOf(shopRows)).toEqual(expect.arrayContaining(openAndLate));
    expect(index.rowSchema).toBe(shopRows.rowSchema);
  });

  it("are those that hold each value where one is asked of the rows where another is held", async () => {
    const store = await storeHolding([open, shut, late]);
    expect(await namesIn(store, shopRows.rowsWhere("count", 2).rowsWhere("isOpen", false))).toEqual(["late"]);
  });

  it("are none where two values are asked of one field, and that is no failure", async () => {
    const store = await storeHolding([open, shut]);
    const rows = await store.scan(shopRows.rowsWhere("name", "open").rowsWhere("name", "shut"));
    expect(await rowsOf(rows)).toEqual([]);
    expect(rows.failures).toEqual([]);
  });

  it("are none of a row that leaves the field out", async () => {
    const noted = schema("Noted", { name: string(), note: optional(string()) });
    const notedShops = indexOverRows(shopRows, noted, ({ data: { name, isOpen } }) => [
      isOpen ? { name } : { name, note: "back soon" },
    ]);
    const store = await storeHolding([open, shut]);
    expect(await namesIn(store, notedShops.rowsWhere("note", "back soon"))).toEqual(["shut"]);
  });

  it("have among their failures what the index read failed on", async () => {
    const misfit = objectFormat.encode(new ObjectValue(shop.link, { name: 1 }));
    const store = await storeHolding([open]);
    await store.write({ roots: [linkOf(misfit)], blobs: [misfit] });
    const rows = await store.scan(shopRows.rowsWhere("name", "open"));
    expect(await rowsOf(rows)).toHaveLength(1);
    expect(rows.failures).toEqual((await store.scan(shopRows)).failures);
    expect(rows.failures.map(({ item }) => item)).toEqual([linkOf(misfit)]);
  });

  it("hold on a later scan those of what was written since", async () => {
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
    const rowsOfAny: Index<Record<string, string>> = indexOver(shopRows, schema("Named", { name: string() }), () => []);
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
});

describe("the blobs of a collection that a path takes a value given of", () => {
  const held = schema("Held", { blob: link() });
  const linksIn = async (store: Store, collection: Collection) => {
    const rows = await store.scan(indexOver(collection, held, ({ link }) => [{ blob: new LinkValue(link) }]));
    return { links: (await rowsOf(rows)).map(({ data }) => data.blob.link).sort(), failures: rows.failures };
  };
  const image = new TextEncoder().encode("an image");
  const noted = schema("Noted", { name: string(), note: optional(string()) });

  it("are the objects that name a schema, where the path takes the schema of any object", async () => {
    const store = await storeHolding([open, shut]);
    await store.write({ roots: [linkOf(image)], blobs: [image] });
    const shops = heldBlobs.membersWhere(anyMemberObject.schema, new LinkValue(shop.link));
    expect(await linksIn(store, shops)).toEqual({ links: [open.link, shut.link].sort(), failures: [] });
  });

  it("are those of the schema that the path takes a field of which hold the value, and no other blob", async () => {
    const store = await storeHolding([open, shut, late]);
    await store.write({ roots: [linkOf(image)], blobs: [image] });
    const withTwo = heldBlobs.membersWhere(member.field("count"), 2);
    expect(await linksIn(store, withTwo)).toEqual({ links: [open.link, late.link].sort(), failures: [] });
  });

  it("are none of an object that leaves the field out", async () => {
    const [bare, away] = [
      encodeObject(noted, { name: "bare" }),
      encodeObject(noted, { name: "away", note: "back soon" }),
    ];
    const store = new Store(new MemoryBackend());
    await store.write({ roots: [bare.link, away.link], blobs: [bare.bytes, away.bytes, ...noted.blobs] });
    const backSoon = heldBlobs.membersWhere(memberObjectOf(noted).field("note"), "back soon");
    expect(await linksIn(store, backSoon)).toEqual({ links: [away.link], failures: [] });
  });

  it("are the rows that `rowsWhere` gives, where the path takes a field of the rows of an index", async () => {
    const store = await storeHolding([open, shut, late]);
    const { links } = await linksIn(store, shopRows.membersWhere(memberObjectOf(shopRow).field("count"), 2));
    const rows = await rowsOf(await store.scan(shopRows.rowsWhere("count", 2)));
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

  it("hold on a later scan those of what was written since", async () => {
    const withTwo = heldBlobs.membersWhere(member.field("count"), 2);
    const store = await storeHolding([open, shut]);
    expect((await linksIn(store, withTwo)).links).toEqual([open.link]);
    await store.write(batchOf(late));
    expect((await linksIn(store, withTwo)).links).toEqual([open.link, late.link].sort());
  });

  it("have among their failures one that names the schema that the path takes it as and does not fit it", async () => {
    const misfit = objectFormat.encode(new ObjectValue(shop.link, { name: 1 }));
    const store = await storeHolding([open]);
    await store.write({ roots: [linkOf(misfit)], blobs: [misfit] });
    const { links, failures } = await linksIn(store, heldBlobs.membersWhere(member.field("name"), "open"));
    expect(links).toEqual([open.link]);
    expect(failures.map(({ item }) => item)).toEqual([linkOf(misfit)]);
  });

  it("are the object that a link given is of, whatever the link is said to link to", async () => {
    const store = await storeHolding([open]);
    const shopSchema = heldBlobs.membersWhere(anyMemberObject.link, new LinkValue(shop.link));
    expect(await linksIn(store, shopSchema)).toEqual({ links: [shop.link], failures: [] });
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
  const heldShops = indexOver(heldObjectsOf(shop), held, ({ link }) => [{ object: new LinkValue(link) }]);
  const heldShopLinksIn = async (store: Store) =>
    (await rowsOf(await store.scan(heldShops))).map(({ data }) => data.object.link);
  const image = new TextEncoder().encode("an image");

  it("are those that name the schema, recorded or not, and no other blob", async () => {
    const store = new Store(new MemoryBackend());
    await store.record({ statements: [open.link], blobs: batchOf(open).blobs });
    await store.write({ roots: [shut.link, linkOf(image)], blobs: [...batchOf(shut).blobs, image] });
    expect((await heldShopLinksIn(store)).sort()).toEqual([open.link, shut.link].sort());
    expect(await namesIn(store, shopNames)).toEqual(["open", "shut"]);
  });

  it("hold one that names the schema and does not fit it, which an index that takes it as the schema fails on", async () => {
    const misfit = objectFormat.encode(new ObjectValue(shop.link, { name: 1 }));
    const store = await storeHolding([open]);
    await store.write({ roots: [linkOf(misfit)], blobs: [misfit] });
    const rows = await store.scan(shopNames);
    expect(await namesIn(store, shopNames)).toEqual(["open"]);
    expect(rows.failures.map(({ item }) => item)).toEqual([linkOf(misfit)]);
    expect(await heldShopLinksIn(store)).toContain(linkOf(misfit));
  });

  it("are one collection for one schema, whichever object holds the schema", () => {
    expect(heldObjectsOf(decodeSchema(shop.bytes))).toBe(heldObjectsOf(shop));
    expect(heldObjectsOf(place)).not.toBe(heldObjectsOf(shop));
  });
});
