import {
  blobsOf,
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
  ascending,
  CollectionQueryable,
  collectionOf,
  heldBlobs,
  heldObjects,
  readGroupOfRows,
  type Source,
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

const rowsOf = async <F extends ValueMap>(source: Source, rows: UniformCollection<F>): Promise<F[]> =>
  (await source.rowsOf(rows)).map(({ data }) => data);

const readOf = async <F extends ValueMap>(queryable: CollectionQueryable, rows: UniformCollection<F>) =>
  rowsOf(queryable.sourceAt(await queryable.store.snapshot()), rows);

const failuresIn = async <F extends ValueMap>(queryable: CollectionQueryable, rows: UniformCollection<F>) =>
  failuresOf(queryable.sourceAt(await queryable.store.snapshot()), rows);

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
    expect(await failuresIn(queryable, routesOfTrips)).toEqual([]);
    expect(await failuresIn(queryable, tripEnds)).toEqual([]);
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
    const sizes = heldBlobs.rowsOfFunction(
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
    const counts = routesOfTrips.groupedBy("right").rowsOfFunction(
      functionGiving(counted, async function* ({ link }, reader) {
        const { key, rows } = await readGroupOfRows(reader, link, entrySchema);
        for (const { data } of rows) await readObject(reader, data.left.link, tripRow);
        yield { route: key as LinkValue<unknown>, count: rows.length };
      }),
    );
    const again = encodeObject(trip, { name: "north again", route: new LinkValue(northward.link) });
    const queryable = await queryableHolding(north, south, again);

    const entries = await queryable.sourceAt(await queryable.store.snapshot()).membersOf(routesOfTrips);
    expect((await readOf(queryable, pointers)).map(({ entry }) => entry.link).toSorted()).toEqual(entries.toSorted());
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
    expect(await failuresIn(queryable, joined)).toEqual([]);
    expect(await readOf(queryable, joined.results.rowsOf(successSchema))).toHaveLength(2);
    expect(await failuresIn(queryable, northwardRoutes)).toEqual([{ input: southward.link, error: refusal }]);
  });

  it("are monotone where the rows of both sides are", () => {
    const routesOfGroups = routes.groupedBy("from").rowsOfFunction(functionGiving(route, () => []));
    expect(routesOfTrips.isMonotone).toBe(true);
    expect(trips.rowsJoinedAt("route", routesOfGroups).isMonotone).toBe(false);
    expect(routesOfGroups.rowsJoinedAt("from", heldBlobs.rowsOf(place)).isMonotone).toBe(false);
  });

  it("have no definition, which the types say", () => {
    expectTypeOf(routesOfTrips).not.toHaveProperty("definition");
    expect(routesOfTrips).not.toHaveProperty("definition");
  });

  it("are refused where the field is not a link", () => {
    const refusal = "a row of Trip Row may hold no link under name";
    // @ts-expect-error: a string links to nothing.
    expect(() => trips.rowsJoinedAt("name", routes)).toThrow(refusal);
    // @ts-expect-error: a string links to nothing.
    expect(() => trips.rowsJoinedAtLinksOf("name")).toThrow(refusal);
    // @ts-expect-error: a string links to nothing.
    expect(() => trips.rowsJoinedAtClosureOf("name")).toThrow(refusal);
  });
});

describe("rows joined at the links and at the closure of what a link leads to, read of a source", () => {
  const linked = schema("Linked", { source: link(), target: link() });
  const linksOfObjects = heldObjects
    .rowsJoinedAtLinksOf("object")
    .rowsTaking(linked)
    .fieldAt("source", "left", "object")
    .field("target", "right")
    .rows();
  const closureOfTrips = trips.rowsJoinedAtClosureOf("route");

  it("are of each object and a link written in it where the rows are those of the objects held, and none of a blob that is no object", async () => {
    const image = new TextEncoder().encode("an image");
    const queryable = await queryableHolding(north);
    await queryable.store.commit({ roots: [linkOf(image)], blobs: [image] });
    const rows = await readOf(queryable, linksOfObjects);
    const targetsFrom = (source: Link<unknown>) =>
      rows.filter((row) => row.source.link === source).map(({ target }) => target.link);
    expect(targetsFrom(north.link).toSorted()).toEqual([trip.link, northward.link].toSorted());
    expect(targetsFrom(lisbon.link)).toEqual([place.link]);
    expect(targetsFrom(linkOf(image))).toEqual([]);
  });

  it("have no failure where a row links to a blob that is no object, which has no link and is its own closure", async () => {
    const image = new TextEncoder().encode("an image");
    const pictured = tripTo("pictured", linkOf(image));
    const queryable = await queryableHolding(north);
    await queryable.store.commit({ roots: [pictured.link], blobs: [pictured.bytes, image] });
    const ofPictured = new LinkValue(tripRowOf(pictured).link);
    const ofLinks = trips.rowsJoinedAtLinksOf("route");
    expect(await readOf(queryable, ofLinks.rowsWhere("left", ofPictured))).toEqual([]);
    expect(
      (await readOf(queryable, closureOfTrips.rowsWhere("left", ofPictured))).map(({ right }) => right.link),
    ).toEqual([linkOf(image)]);
    expect(await failuresIn(queryable, ofLinks)).toEqual([]);
    expect(await failuresIn(queryable, closureOfTrips)).toEqual([]);
  });

  it("reach from a row given of others as from a blob, also blobs that the store does not hold", async () => {
    const queryable = await queryableHolding(north);
    const ordered = trips.orderedBy(ascending("name"));
    const linksReached = await readOf(queryable, ordered.rowsJoinedAtLinksOf("row"));
    expect(linksReached.map(({ right }) => right.link).toSorted()).toEqual([tripRow.link, northward.link].toSorted());
    expect(await queryable.store.get(tripRow.link)).toBeUndefined();
    const closureReached = await readOf(queryable, ordered.rowsJoinedAtClosureOf("row"));
    const closure = new Set([
      ...blobsOf(tripRowOf(north)).map(linkOf),
      ...(await queryable.store.closure(northward.link)).keys(),
    ]);
    expect(closureReached.map(({ right }) => right.link).toSorted()).toEqual([...closure].toSorted());
  });

  it("hold an entry to each blob in the closure, also one that a collection does not list", async () => {
    const queryable = await queryableHolding(north, south);
    const listed = collectionOf([north.link, porto.link, faro.link]);
    await queryable.store.commit({ roots: [listed.link], blobs: blobsOf(listed) });
    const entries = await rowsOf(await queryable.sourceOfCollection(listed.link), closureOfTrips);
    const closure = [...(await queryable.store.closure(northward.link)).keys()];
    expect(entries.map(({ left }) => left.link)).toEqual(closure.map(() => tripRowOf(north).link));
    expect(entries.map(({ right }) => right.link).toSorted()).toEqual(closure.toSorted());
  });

  it("are monotone where the rows on the left are", () => {
    expect(closureOfTrips.isMonotone).toBe(true);
    expect(trips.orderedBy(ascending("name")).rowsJoinedAtLinksOf("row").isMonotone).toBe(false);
  });
});
