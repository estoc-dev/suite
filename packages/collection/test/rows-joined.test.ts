import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  readObject,
  type ValueMap,
} from "@estoc/object";
import { entrySchema } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, expectTypeOf, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  CollectionQueryable,
  heldBlobs,
  indexOver,
  readGroupOfRows,
  successSchema,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf, functionGiving, functionsMade, indexOverObjects } from "./objects.ts";

const place = schema("Place", { city: string() });
const route = schema("Route", { from: link(), to: link() });
const trip = schema("Trip", { name: string(), route: link() });
const schemas = [place, route, trip].flatMap(({ blobs }) => blobs);

const tripRow = schema("Trip Row", { name: string(), route: link() });
const trips = heldBlobs.rowsOf(trip).rowsTaking(tripRow).field("name", "name").field("route", "route").rows();
const routes = heldBlobs.rowsOf(route);
const routesOfTrips = trips.rowsJoinedAt("route", routes);

const tripEnd = schema("Trip End", { name: string(), from: link(), to: link() });
const tripEnds = routesOfTrips
  .rowsTaking(tripEnd)
  .fieldAt("name", "left", "name")
  .fieldAt("from", "right", "from")
  .fieldAt("to", "right", "to")
  .rows();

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

async function queryableHolding(...objects: readonly EncodedObject[]): Promise<CollectionQueryable> {
  const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
  await queryable.store.commit(batchOf(...objects));
  return queryable;
}

async function rowsOf<F extends ValueMap>(rows: AsyncIterable<EncodedObject<F>>): Promise<F[]> {
  const listed: F[] = [];
  for await (const { data } of rows) listed.push(data);
  return listed;
}

const readOf = async <F extends ValueMap>(queryable: CollectionQueryable, rows: UniformCollection<F>) =>
  rowsOf(rows.boundTo(queryable.collectionOf(await queryable.store.snapshot())));

const boundIn = async <F extends ValueMap>(queryable: CollectionQueryable, rows: UniformCollection<F>) =>
  rows.boundTo(queryable.collectionOf(await queryable.store.snapshot()));

const tripRowOf = ({ data }: typeof north) => encodeObject(tripRow, data);

const tripTo = (name: string, routeLink: Link<unknown>) =>
  encodeObject(trip, { name, route: new LinkValue(routeLink) });

describe("rows joined at a link to others, read of a source", () => {
  it("are entries that hold the link of the row on each side, also of a row that the store holds no blob of", async () => {
    const queryable = await queryableHolding(north, south);
    const entries = await readOf(queryable, routesOfTrips);
    expect(entries.map(({ left, right }) => [left.link, right.link]).toSorted()).toEqual(
      [
        [tripRowOf(north).link, northward.link],
        [tripRowOf(south).link, southward.link],
      ].toSorted(),
    );
    expect(await queryable.store.get(tripRowOf(north).link)).toBeUndefined();
    expect(routesOfTrips.rowSchema).toBe(entrySchema);
  });

  it("are none of a row that links to a blob that is no row of the other side, which is no failure", async () => {
    const image = new TextEncoder().encode("an image");
    const misfit = objectFormat.encode(new ObjectValue(route.link, { from: 1 }));
    const strays = [
      tripTo("to a place", lisbon.link),
      tripTo("pictured", linkOf(image)),
      tripTo("astray", linkOf(misfit)),
    ];
    const queryable = await queryableHolding(north);
    await queryable.store.commit({
      roots: strays.map(({ link }) => link),
      blobs: [...strays.map(({ bytes }) => bytes), image, misfit],
    });
    expect(await readOf(queryable, trips)).toHaveLength(4);
    expect((await readOf(queryable, tripEnds)).map(({ name }) => name)).toEqual(["north"]);
    expect(await failuresOf(await boundIn(queryable, routesOfTrips))).toEqual([]);
    expect(await failuresOf(await boundIn(queryable, tripEnds))).toEqual([]);
  });

  it("give the fields of the row on either side to rows taken of them", async () => {
    const queryable = await queryableHolding(north, south);
    const ends = await readOf(queryable, tripEnds);
    expect(Object.fromEntries(ends.map(({ name, from, to }) => [name, [from.link, to.link]]))).toEqual({
      north: [lisbon.link, porto.link],
      south: [lisbon.link, faro.link],
    });
  });

  it("are joined to rows that were taken of others and to rows that a function gives, by the link of each", async () => {
    const end = schema("End", { to: link() });
    const ends = routes.rowsTaking(end).field("to", "to").rows();
    const sized = schema("Sized", { size: integer() });
    const sizes = indexOver(
      heldBlobs,
      functionGiving(sized, ({ link, bytes }) => (link === northward.link ? [{ size: bytes.length }] : [])),
    );
    const pointer = schema("Pointer", { row: link() });
    const reached = schema("Reached", { to: link() });
    const queryable = await queryableHolding(north, south);

    const toEnds = ends.rowsTaking(pointer).link("row").rows().rowsJoinedAt("row", ends);
    const reachedEnds = toEnds.rowsTaking(reached).fieldAt("to", "right", "to").rows();
    expect((await readOf(queryable, reachedEnds)).map(({ to }) => to.link).toSorted()).toEqual(
      [porto.link, faro.link].toSorted(),
    );
    const toSizes = sizes.rowsTaking(pointer).link("row").rows().rowsJoinedAt("row", sizes);
    expect(await readOf(queryable, toSizes.rowsTaking(sized).fieldAt("size", "right", "size").rows())).toEqual([
      { size: northward.bytes.length },
    ]);
  });

  it("are joined again at a link that rows taken of them hold", async () => {
    const named = schema("Named End", { name: string(), city: string() });
    const places = heldBlobs.rowsOf(place);
    const destinations = tripEnds
      .rowsJoinedAt("to", places)
      .rowsTaking(named)
      .fieldAt("name", "left", "name")
      .fieldAt("city", "right", "city")
      .rows();
    const queryable = await queryableHolding(north, south);
    expect((await readOf(queryable, destinations)).map(({ name, city }) => `${name} to ${city}`).toSorted()).toEqual([
      "north to Porto",
      "south to Faro",
    ]);
  });

  it("are objects that a source keeps, so the link of each is taken and they are grouped and read by a function", async () => {
    const pointer = schema("Pointer", { entry: link(), route: link() });
    const pointers = routesOfTrips.rowsTaking(pointer).link("entry").field("route", "right").rows();
    const counted = schema("Counted", { route: link(), count: integer() });
    const counts = indexOver(
      routesOfTrips.groupedBy("right"),
      functionGiving(counted, async function* ({ link }, reader) {
        const { key, rows } = await readGroupOfRows(reader, link, entrySchema);
        for (const { data } of rows) await readObject(reader, data.left.link, tripRow);
        yield { route: key as LinkValue<unknown>, count: rows.length };
      }),
    );
    const again = encodeObject(trip, { name: "north again", route: new LinkValue(northward.link) });
    const queryable = await queryableHolding(north, south, again);

    const entries = await boundIn(queryable, routesOfTrips);
    expect((await readOf(queryable, pointers)).map(({ entry }) => entry.link).toSorted()).toEqual(
      (await entries.members()).toSorted(),
    );
    expect((await readOf(queryable, counts)).map(({ route, count }) => [route.link, count]).toSorted()).toEqual(
      [
        [northward.link, 2],
        [southward.link, 1],
      ].toSorted(),
    );
  });

  it("have for results those of the entry taken of each row on the left, and none of the rows on the right", async () => {
    const refusal = "no route southward";
    const northwardRoutes = indexOverObjects(heldBlobs, route, route, (object) => {
      if (object.link === southward.link) throw new Error(refusal);
      return [object.data];
    });
    const joined = trips.rowsJoinedAt("route", northwardRoutes);
    const queryable = await queryableHolding(north, south);

    expect((await readOf(queryable, joined)).map(({ right }) => right.link)).toEqual([northward.link]);
    expect(await failuresOf(await boundIn(queryable, joined))).toEqual([]);
    expect(await readOf(queryable, (await boundIn(queryable, joined)).results.rowsOf(successSchema))).toHaveLength(2);
    expect(await failuresOf(await boundIn(queryable, northwardRoutes))).toEqual([
      { input: southward.link, error: refusal },
    ]);
  });

  it("are monotone where the rows of both sides are", () => {
    const routesOfGroups = indexOver(
      routes.groupedBy("from"),
      functionGiving(route, () => []),
    );
    expect(routesOfTrips.isMonotone).toBe(true);
    expect(trips.rowsJoinedAt("route", routesOfGroups).isMonotone).toBe(false);
    expect(routesOfGroups.rowsJoinedAt("from", heldBlobs.rowsOf(place)).isMonotone).toBe(false);
  });

  it("have no definition, which the types say", () => {
    expectTypeOf(routesOfTrips).not.toHaveProperty("definition");
    expect(routesOfTrips).not.toHaveProperty("definition");
  });

  it("are refused where the field is not a link", () => {
    // @ts-expect-error: a string links to nothing.
    expect(() => trips.rowsJoinedAt("name", routes)).toThrow("a row of Trip Row may hold no link under name");
  });
});

describe("rows joined where a field of each holds the same, read of a source", () => {
  const departure = schema("Departure", { from: link(), route: link() });
  const departures = routes.rowsTaking(departure).field("from", "from").link("route").rows();
  const arrival = schema("Arrival", { to: link(), size: integer() });
  const arrivals = indexOverObjects(heldBlobs, route, arrival, ({ data, bytes }) => [
    { to: data.to, size: bytes.length },
  ]);
  const eastward = encodeObject(route, { from: new LinkValue(porto.link), to: new LinkValue(lisbon.link) });
  const connections = departures.rowsJoinedWhere("from", arrivals, "to");

  async function queryableHoldingRoutes(): Promise<CollectionQueryable> {
    const queryable = await queryableHolding(north, south);
    await queryable.store.commit({ roots: [eastward.link], blobs: [eastward.bytes] });
    return queryable;
  }

  const departureOf = (route: typeof northward) =>
    encodeObject(departure, { from: route.data.from, route: new LinkValue(route.link) });
  const arrivalOf = (route: typeof northward) => encodeObject(arrival, { to: route.data.to, size: route.bytes.length });

  it("are an entry of the links of each pair, of rows that were taken of others and of rows that a function gives", async () => {
    const queryable = await queryableHoldingRoutes();
    const entries = await readOf(queryable, connections);
    expect(entries.map(({ left, right }) => [left.link, right.link]).toSorted()).toEqual(
      [
        [departureOf(northward).link, arrivalOf(eastward).link],
        [departureOf(southward).link, arrivalOf(eastward).link],
        [departureOf(eastward).link, arrivalOf(northward).link],
      ].toSorted(),
    );
    expect(connections.rowSchema).toBe(entrySchema);
  });

  it("give the fields of the row on either side to rows taken of them, and are compared and grouped", async () => {
    const leg = schema("Leg", { route: link(), size: integer() });
    const legs = connections.rowsTaking(leg).fieldAt("route", "left", "route").fieldAt("size", "right", "size").rows();
    const queryable = await queryableHoldingRoutes();

    expect((await readOf(queryable, legs)).map(({ route, size }) => [route.link, size]).toSorted()).toEqual(
      [
        [northward.link, eastward.bytes.length],
        [southward.link, eastward.bytes.length],
        [eastward.link, northward.bytes.length],
      ].toSorted(),
    );
    const afterEastward = connections.rowsWhere("left", new LinkValue(departureOf(eastward).link));
    expect((await readOf(queryable, afterEastward)).map(({ right }) => right.link)).toEqual([
      arrivalOf(northward).link,
    ]);
    const bound = await boundIn(queryable, connections);
    expect(await bound.groupedBy("right").memberCount()).toBe(2);
  });

  it("are read by a function with the row on either side in the closure of each", async () => {
    const leg = schema("Leg", { from: link(), size: integer() });
    const legs = indexOver(
      connections,
      functionGiving(leg, async function* ({ link }, reader) {
        const { data } = await readObject(reader, link, entrySchema);
        const [left, right] = [
          await readObject(reader, data.left.link, departure),
          await readObject(reader, data.right.link, arrival),
        ];
        yield { from: left.data.from, size: right.data.size };
      }),
    );
    const queryable = await queryableHoldingRoutes();
    expect(await readOf(queryable, legs)).toHaveLength(2);
    expect(await failuresOf(await boundIn(queryable, legs))).toEqual([]);
  });

  it("hold in a later snapshot those of what was written since, and are worked out with no step kept", async () => {
    const queryable = await queryableHolding(north, south);
    expect(await readOf(queryable, connections)).toEqual([]);
    await queryable.store.commit({ roots: [eastward.link], blobs: [eastward.bytes] });
    const bound = await boundIn(queryable, connections);
    expect(await bound.memberCount()).toBe(3);
    expect(await bound.results.memberCount()).toBe(0);
    expect(connections.isMonotone).toBe(true);
  });
});
