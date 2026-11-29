import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  type ValueMap,
} from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  anyMemberObject,
  type Collection,
  heldBlobs,
  indexOver,
  linkedBlob,
  MemoryBackend,
  memberObjectOf,
  Store,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf, indexOverRows } from "./objects.ts";

const place = schema("Place", { city: string() });
const route = schema("Route", { from: link(), to: link() });
const trip = schema("Trip", { name: string(), route: link() });
const schemas = [place, route, trip].flatMap(({ blobs }) => blobs);

const tripRow = schema("Trip Row", { name: string(), route: link() });
const ends = schema("Ends", { from: link(), to: link() });
const memberTrip = memberObjectOf(trip);
const memberRoute = memberObjectOf(route);
const trips = heldBlobs.rowsTaking(tripRow, { name: memberTrip.field("name"), route: memberTrip.field("route") });
const endPaths = { from: memberRoute.field("from"), to: memberRoute.field("to") };
const routeEnds = linkedBlob.rowsTaking(ends, endPaths);
const tripEnds = trips.rowsJoinedAt("route", routeEnds);

const lisbon = encodeObject(place, { city: "Lisbon" });
const porto = encodeObject(place, { city: "Porto" });
const faro = encodeObject(place, { city: "Faro" });
const northward = encodeObject(route, { from: new LinkValue(lisbon.link), to: new LinkValue(porto.link) });
const southward = encodeObject(route, { from: new LinkValue(lisbon.link), to: new LinkValue(faro.link) });
const north = encodeObject(trip, { name: "north", route: new LinkValue(northward.link) });
const south = encodeObject(trip, { name: "south", route: new LinkValue(southward.link) });

const batchOf = (...objects: readonly EncodedObject[]) => ({
  roots: objects.map(({ link }) => link),
  blobs: [...[...objects, northward, southward, lisbon, porto, faro].map(({ bytes }) => bytes), ...schemas],
});

async function storeHolding(...objects: readonly EncodedObject[]): Promise<Store> {
  const store = new Store(new MemoryBackend());
  await store.write(batchOf(...objects));
  return store;
}

async function rowsOf<F extends ValueMap>(rows: AsyncIterable<EncodedObject<F>>): Promise<F[]> {
  const listed: F[] = [];
  for await (const { data } of rows) listed.push(data);
  return listed;
}

type RowOf<C> = C extends UniformCollection<infer F> ? F : never;

const endsByName = async (store: Pick<Store, "snapshot">) =>
  Object.fromEntries(
    (await rowsOf(tripEnds.boundTo(await store.snapshot()))).map(({ name, route, from, to }) => [
      name,
      [route.link, from.link, to.link],
    ]),
  );

const tripTo = (name: string, routeLink: Link<unknown>) =>
  encodeObject(trip, { name, route: new LinkValue(routeLink) });

describe("the rows of an index joined to those of the blob that a field links to", () => {
  it("hold what the row holds and what the row of the blob linked to holds", async () => {
    const store = await storeHolding(north, south);
    expect(await endsByName(store)).toEqual({
      north: [northward.link, lisbon.link, porto.link],
      south: [southward.link, lisbon.link, faro.link],
    });
    expect(await failuresOf(tripEnds.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("are none of a row that links to a blob that gives no row", async () => {
    const image = new TextEncoder().encode("an image");
    const toPlace = tripTo("to a place", lisbon.link);
    const pictured = tripTo("pictured", linkOf(image));
    const store = await storeHolding(north);
    await store.write({ roots: [toPlace.link, pictured.link], blobs: [toPlace.bytes, pictured.bytes, image] });
    expect(await rowsOf(trips.boundTo(await store.snapshot()))).toHaveLength(3);
    expect(Object.keys(await endsByName(store))).toEqual(["north"]);
    expect(await failuresOf(tripEnds.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("are of a schema that has the fields of both and an empty title", () => {
    expect(tripEnds.rowSchema.document).toEqual({
      title: "",
      fields: { ...tripRow.document.fields, ...ends.document.fields },
    });
    expectTypeOf<RowOf<typeof tripEnds>>().toEqualTypeOf<RowOf<typeof trips> & RowOf<typeof routeEnds>>();
  });

  it("are of one schema where two joins come to the same fields", () => {
    const named = schema("Named", { name: string(), from: link() });
    const tos = schema("To", { to: link(), route: link() });
    const joined = heldBlobs
      .rowsTaking(named, { name: memberTrip.field("name"), from: memberTrip.field("route") })
      .rowsJoinedAt("from", linkedBlob.rowsTaking(tos, { to: memberRoute.field("to"), route: memberRoute.link }));
    expect(joined.rowSchema.link).toBe(tripEnds.rowSchema.link);
  });

  it("are none of a row that links to an object that names the schema taken and does not fit it, which is no failure", async () => {
    const misfit = objectFormat.encode(new ObjectValue(route.link, { from: 1 }));
    const astray = tripTo("astray", linkOf(misfit));
    const store = await storeHolding(north);
    await store.write({ roots: [astray.link], blobs: [astray.bytes, misfit] });
    expect((await rowsOf(tripEnds.boundTo(await store.snapshot()))).map(({ name }) => name)).toEqual(["north"]);
    expect(await failuresOf(tripEnds.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("fail to be read where the store does not hold a blob that a row links to", async () => {
    const absent = linkOf(new TextEncoder().encode("held by no store"));
    const astray = indexOverRows(trips, tripRow, ({ data: { name } }) => [{ name, route: new LinkValue(absent) }]);
    const store = await storeHolding(north);
    await expect(rowsOf(astray.rowsJoinedAt("route", routeEnds).boundTo(await store.snapshot()))).rejects.toThrow(
      `gives no blob for ${absent}`,
    );
  });

  it("are joined again at a field that the join brought", async () => {
    const origin = schema("Origin", { city: string() });
    const origins = linkedBlob.rowsTaking(origin, { city: memberObjectOf(place).field("city") });
    const store = await storeHolding(north, south);
    const rows = await rowsOf(
      tripEnds
        .rowsJoinedAt("from", origins)
        .rowsJoinedAt(
          "to",
          linkedBlob.rowsTaking(schema("End", { end: string() }), { end: memberObjectOf(place).field("city") }),
        )
        .boundTo(await store.snapshot()),
    );
    expect(rows.map(({ name, city, end }) => `${name}: ${city} to ${end}`).sort()).toEqual([
      "north: Lisbon to Porto",
      "south: Lisbon to Faro",
    ]);
  });

  it("are filtered, and have fields taken of them, as the rows of any index", async () => {
    const store = await storeHolding(north, south);
    const toFaro = tripEnds.rowsWhere("to", new LinkValue(faro.link));
    const joinedRow = memberObjectOf(toFaro.rowSchema);
    const names = toFaro.rowsTaking(schema("Trip Name", { name: string() }), { name: joinedRow.field("name") });
    expect(await rowsOf(names.boundTo(await store.snapshot()))).toEqual([{ name: "south" }]);
  });

  it("hold in a later snapshot those of what was written since", async () => {
    const store = await storeHolding(north);
    expect(Object.keys(await endsByName(store))).toEqual(["north"]);
    await store.write(batchOf(south));
    expect(Object.keys(await endsByName(store)).sort()).toEqual(["north", "south"]);
  });

  it("have no definition, where both of those joined have one", () => {
    expect(trips.definition).toBeDefined();
    expect(routeEnds.definition).toBeDefined();
    expectTypeOf(tripEnds).not.toHaveProperty("definition");
  });

  it("are refused where both have a field of one name", () => {
    const routed = schema("Routed", { route: link(), to: link() });
    const routes = linkedBlob.rowsTaking(routed, { route: memberRoute.link, to: memberRoute.field("to") });
    expect(() => trips.rowsJoinedAt("route", routes)).toThrow("the rows joined both have a field route");
  });

  it("are refused where the field is not a link", () => {
    // @ts-expect-error A string links to nothing.
    expect(() => trips.rowsJoinedAt("name", routeEnds)).toThrow("a row of Trip Row may hold no link under name");
  });

  it("are refused where what they are joined to reads anything but linkedBlob, an index that reads it among them", () => {
    const refusal = "this one reads something else";
    expect(() => trips.rowsJoinedAt("route", heldBlobs.rowsTaking(ends, endPaths))).toThrow(refusal);
    const selection = routeEnds.rowsWhere("to", new LinkValue(faro.link));
    // @ts-expect-error A selection of the rows of an index is not an index.
    expect(() => trips.rowsJoinedAt("route", selection)).toThrow(refusal);
    expect(() => trips.rowsJoinedAt("route", routeEnds.union(heldBlobs.rowsTaking(ends, endPaths)))).toThrow(refusal);
  });

  it("hold the rows of every part where what they are joined to is a union", async () => {
    const turned = linkedBlob.rowsTaking(ends, { from: memberRoute.field("to"), to: memberRoute.field("from") });
    const store = await storeHolding(north);
    const rows = await rowsOf(trips.rowsJoinedAt("route", routeEnds.union(turned)).boundTo(await store.snapshot()));
    expect(rows.map(({ from, to }) => [from.link, to.link]).sort()).toEqual(
      [
        [lisbon.link, porto.link],
        [porto.link, lisbon.link],
      ].sort(),
    );
  });

  it("hold, where one part of the union throws on the blob linked to, the rows and failures of a union of the joins to each part", async () => {
    const reference = schema("Reference", { reference: link() });
    const ofAnyObject = linkedBlob.rowsTaking(reference, { reference: anyMemberObject.link });
    const ofNorthward: typeof ofAnyObject = indexOver(linkedBlob, reference, ({ link }) => {
      if (link !== northward.link) throw new Error("not northward");
      return [{ reference: new LinkValue(link) }];
    });
    const store = await storeHolding(north, south);
    const readingOf = async (joined: UniformCollection<RowOf<typeof trips> & RowOf<typeof ofAnyObject>>) => ({
      names: (await rowsOf(joined.boundTo(await store.snapshot()))).map(({ name }) => name).sort(),
      failures: await failuresOf(joined.boundTo(await store.snapshot())),
    });
    const joinTo = (linked: typeof ofAnyObject) => trips.rowsJoinedAt("route", linked);
    const ofEachJoin = await readingOf(joinTo(ofAnyObject).union(joinTo(ofNorthward)));
    expect(ofEachJoin).toEqual({
      names: ["north", "south"],
      failures: [{ input: encodeObject(tripRow, south.data).link, error: "not northward" }],
    });
    expect(await readingOf(joinTo(ofAnyObject.union(ofNorthward)))).toEqual(ofEachJoin);
    expect(await readingOf(joinTo(ofNorthward.union(ofAnyObject)))).toEqual(ofEachJoin);
  });

  it("hold what a function gives of the blob linked to", async () => {
    const sized = schema("Sized", { size: integer() });
    const sizes = indexOver(linkedBlob, sized, ({ bytes }) => [{ size: bytes.length }]);
    const store = await storeHolding(north);
    expect(await rowsOf(trips.rowsJoinedAt("route", sizes).boundTo(await store.snapshot()))).toEqual([
      { name: "north", route: new LinkValue(northward.link), size: northward.bytes.length },
    ]);
  });

  it("fail on the row that links to a blob where a function gives a row of the blob that does not fit, with the error the function fails with over the blobs held", async () => {
    const counted = schema("Counted", { count: integer() });
    const countsOver = (collection: Collection) =>
      indexOver(collection, counted, ({ bytes }) => {
        const count = Number(new TextDecoder().decode(bytes));
        return Number.isFinite(count) ? [{ count }] : [];
      });
    const whole = new TextEncoder().encode("2");
    const fraction = new TextEncoder().encode("1.5");
    const [toWhole, toFraction] = [tripTo("whole", linkOf(whole)), tripTo("fraction", linkOf(fraction))];
    const store = await storeHolding(north);
    await store.write({
      roots: [toWhole.link, toFraction.link],
      blobs: [toWhole.bytes, toFraction.bytes, whole, fraction],
    });
    const joined = trips.rowsJoinedAt("route", countsOver(linkedBlob));
    expect(await rowsOf(joined.boundTo(await store.snapshot()))).toEqual([
      { name: "whole", route: new LinkValue(linkOf(whole)), count: 2 },
    ]);
    const [overHeld] = await failuresOf(countsOver(heldBlobs).boundTo(await store.snapshot()));
    expect(overHeld?.input).toBe(linkOf(fraction));
    expect(await failuresOf(joined.boundTo(await store.snapshot()))).toEqual([
      { input: encodeObject(tripRow, toFraction.data).link, error: overHeld?.error },
    ]);
  });

  it("fail the reading of what they are joined to, which a source gives no blob", async () => {
    const store = await storeHolding(north);
    await expect(rowsOf(routeEnds.boundTo(await store.snapshot()))).rejects.toThrow("a source gives it no blob");
  });
});
