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
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, expectTypeOf, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  type Collection,
  CollectionQueryable,
  heldBlobs,
  indexOver,
  linkedBlob,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf, functionGiving, functionsMade } from "./objects.ts";

const place = schema("Place", { city: string() });
const route = schema("Route", { from: link(), to: link() });
const trip = schema("Trip", { name: string(), route: link() });
const schemas = [place, route, trip].flatMap(({ blobs }) => blobs);

const tripRow = schema("Trip Row", { name: string(), route: link() });
const ends = schema("Ends", { from: link(), to: link() });
const trips = heldBlobs.rowsOf(trip).rowsTaking(tripRow).field("name", "name").field("route", "route").rows();
const routeEndsAmong = (collection: Collection) =>
  collection.rowsOf(route).rowsTaking(ends).field("from", "from").field("to", "to").rows();
const routeEnds = routeEndsAmong(linkedBlob);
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

type RowOf<C> = C extends UniformCollection<infer F> ? F : never;

const endsByName = async (queryable: CollectionQueryable) =>
  Object.fromEntries(
    (await rowsOf(tripEnds.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(
      ({ name, route, from, to }) => [name, [route.link, from.link, to.link]],
    ),
  );

const tripTo = (name: string, routeLink: Link<unknown>) =>
  encodeObject(trip, { name, route: new LinkValue(routeLink) });

describe("the rows of an index joined to those of the blob that a field links to", () => {
  const refusal =
    "rows are joined to those that a schema or a mapping gives of linkedBlob, or to what is taken of them, and these are neither";

  it("hold what the row holds and what the row of the blob linked to holds", async () => {
    const queryable = await queryableHolding(north, south);
    expect(await endsByName(queryable)).toEqual({
      north: [northward.link, lisbon.link, porto.link],
      south: [southward.link, lisbon.link, faro.link],
    });
    expect(await failuresOf(tripEnds.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
  });

  it("are none of a row that links to a blob that gives no row", async () => {
    const image = new TextEncoder().encode("an image");
    const toPlace = tripTo("to a place", lisbon.link);
    const pictured = tripTo("pictured", linkOf(image));
    const queryable = await queryableHolding(north);
    await queryable.store.commit({
      roots: [toPlace.link, pictured.link],
      blobs: [toPlace.bytes, pictured.bytes, image],
    });
    expect(await rowsOf(trips.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toHaveLength(3);
    expect(Object.keys(await endsByName(queryable))).toEqual(["north"]);
    expect(await failuresOf(tripEnds.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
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
      .rowsOf(trip)
      .rowsTaking(named)
      .field("name", "name")
      .field("from", "route")
      .rows()
      .rowsJoinedAt("from", linkedBlob.rowsOf(route).rowsTaking(tos).field("to", "to").link("route").rows());
    expect(joined.rowSchema.link).toBe(tripEnds.rowSchema.link);
  });

  it("are none of a row that links to an object that names the schema taken and does not fit it, which is no failure", async () => {
    const misfit = objectFormat.encode(new ObjectValue(route.link, { from: 1 }));
    const astray = tripTo("astray", linkOf(misfit));
    const queryable = await queryableHolding(north);
    await queryable.store.commit({ roots: [astray.link], blobs: [astray.bytes, misfit] });
    expect(
      (await rowsOf(tripEnds.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(
        ({ name }) => name,
      ),
    ).toEqual(["north"]);
    expect(await failuresOf(tripEnds.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
  });

  it("are joined again at a field that the join brought", async () => {
    const origin = schema("Origin", { city: string() });
    const origins = linkedBlob.rowsOf(place).rowsTaking(origin).field("city", "city").rows();
    const queryable = await queryableHolding(north, south);
    const rows = await rowsOf(
      tripEnds
        .rowsJoinedAt("from", origins)
        .rowsJoinedAt(
          "to",
          linkedBlob
            .rowsOf(place)
            .rowsTaking(schema("End", { end: string() }))
            .field("end", "city")
            .rows(),
        )
        .boundTo(queryable.collectionOf(await queryable.store.snapshot())),
    );
    expect(rows.map(({ name, city, end }) => `${name}: ${city} to ${end}`).sort()).toEqual([
      "north: Lisbon to Porto",
      "south: Lisbon to Faro",
    ]);
  });

  it("are filtered, and have fields taken of them, as the rows of any index", async () => {
    const queryable = await queryableHolding(north, south);
    const toFaro = tripEnds.rowsWhere("to", new LinkValue(faro.link));
    const names = toFaro
      .rowsTaking(schema("Trip Name", { name: string() }))
      .field("name", "name")
      .rows();
    expect(await rowsOf(names.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      { name: "south" },
    ]);
  });

  it("hold in a later snapshot those of what was written since", async () => {
    const queryable = await queryableHolding(north);
    expect(Object.keys(await endsByName(queryable))).toEqual(["north"]);
    await queryable.store.commit(batchOf(south));
    expect(Object.keys(await endsByName(queryable)).sort()).toEqual(["north", "south"]);
  });

  it("have no definition, which the types say", () => {
    expectTypeOf(tripEnds).not.toHaveProperty("definition");
    expect(tripEnds).not.toHaveProperty("definition");
  });

  it("hold every field of the object linked to where the objects of a schema are what they are joined to", async () => {
    const named = schema("Named", { name: string(), end: link() });
    const namedEnds = heldBlobs.rowsOf(trip).rowsTaking(named).field("name", "name").field("end", "route").rows();
    const queryable = await queryableHolding(north);
    expect(
      await rowsOf(
        namedEnds
          .rowsJoinedAt("end", linkedBlob.rowsOf(route))
          .boundTo(queryable.collectionOf(await queryable.store.snapshot())),
      ),
    ).toEqual([{ name: "north", end: new LinkValue(northward.link), ...northward.data }]);
  });

  it("are refused where both have a field of one name", () => {
    const routed = schema("Routed", { route: link(), to: link() });
    const routes = linkedBlob.rowsOf(route).rowsTaking(routed).link("route").field("to", "to").rows();
    expect(() => trips.rowsJoinedAt("route", routes)).toThrow("the rows joined both have a field route");
  });

  it("are refused where the field is not a link", () => {
    // @ts-expect-error: a string links to nothing.
    expect(() => trips.rowsJoinedAt("name", routeEnds)).toThrow("a row of Trip Row may hold no link under name");
  });

  it("are refused where what they are joined to reads anything but linkedBlob", () => {
    expect(() => trips.rowsJoinedAt("route", routeEndsAmong(heldBlobs))).toThrow(refusal);
  });

  it("are refused where what they are joined to is a selection or a union of what is read of linkedBlob", () => {
    const selection = routeEnds.rowsWhere("to", new LinkValue(faro.link));
    expect(() => trips.rowsJoinedAt("route", selection)).toThrow(refusal);
    const turned = linkedBlob.rowsOf(route).rowsTaking(ends).field("from", "to").field("to", "from").rows();
    expect(() => trips.rowsJoinedAt("route", routeEnds.union(turned))).toThrow(refusal);
  });

  it("are refused where what they are joined to takes the link of a row that is worked out of the blob linked to", () => {
    const reference = schema("Reference", { reference: link() });
    const refusal = "rows joined take the link of the object linked to alone, and these take that of a row";
    expect(() =>
      trips.rowsJoinedAt("route", linkedBlob.rowsOfObjects().rowsTaking(reference).link("reference").rows()),
    ).toThrow(refusal);
    expect(() => trips.rowsJoinedAt("route", routeEnds.rowsTaking(reference).link("reference").rows())).toThrow(
      refusal,
    );
  });

  it("hold, in a union of joins where what one is joined to throws on the blob linked to, the rows of the others and that failure", async () => {
    const reference = schema("Reference", { reference: link() });
    const ofAnyObject = linkedBlob.rowsOfObjects().rowsTaking(reference).field("reference", "object").rows();
    const ofNorthward: typeof ofAnyObject = indexOver(
      linkedBlob,
      functionGiving(reference, ({ link }) => {
        if (link !== northward.link) throw new Error("not northward");
        return [{ reference: new LinkValue(link) }];
      }),
    );
    const queryable = await queryableHolding(north, south);
    const readingOf = async (joined: UniformCollection<RowOf<typeof trips> & RowOf<typeof ofAnyObject>>) => ({
      names: (await rowsOf(joined.boundTo(queryable.collectionOf(await queryable.store.snapshot()))))
        .map(({ name }) => name)
        .sort(),
      failures: await failuresOf(joined.boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
    });
    const joinTo = (linked: typeof ofAnyObject) => trips.rowsJoinedAt("route", linked);
    expect(await readingOf(joinTo(ofAnyObject).union(joinTo(ofNorthward)))).toEqual({
      names: ["north", "south"],
      failures: [{ input: encodeObject(tripRow, south.data).link, error: "not northward" }],
    });
  });

  it("hold what a function gives of the blob linked to", async () => {
    const sized = schema("Sized", { size: integer() });
    const sizes = indexOver(
      linkedBlob,
      functionGiving(sized, ({ bytes }) => [{ size: bytes.length }]),
    );
    const queryable = await queryableHolding(north);
    expect(
      await rowsOf(
        trips.rowsJoinedAt("route", sizes).boundTo(queryable.collectionOf(await queryable.store.snapshot())),
      ),
    ).toEqual([{ name: "north", route: new LinkValue(northward.link), size: northward.bytes.length }]);
  });

  it("fail on the row that links to a blob where a function gives a row of the blob that does not fit, with the error the function fails with over the blobs held", async () => {
    const counted = schema("Counted", { count: integer() });
    const counts = functionGiving(counted, ({ bytes }) => {
      const count = Number(new TextDecoder().decode(bytes));
      return Number.isFinite(count) ? [{ count }] : [];
    });
    const whole = new TextEncoder().encode("2");
    const fraction = new TextEncoder().encode("1.5");
    const [toWhole, toFraction] = [tripTo("whole", linkOf(whole)), tripTo("fraction", linkOf(fraction))];
    const queryable = await queryableHolding(north);
    await queryable.store.commit({
      roots: [toWhole.link, toFraction.link],
      blobs: [toWhole.bytes, toFraction.bytes, whole, fraction],
    });
    const joined = trips.rowsJoinedAt("route", indexOver(linkedBlob, counts));
    expect(await rowsOf(joined.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      { name: "whole", route: new LinkValue(linkOf(whole)), count: 2 },
    ]);
    const [overHeld] = await failuresOf(
      indexOver(heldBlobs, counts).boundTo(queryable.collectionOf(await queryable.store.snapshot())),
    );
    expect(overHeld?.input).toBe(linkOf(fraction));
    expect(await failuresOf(joined.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      { input: encodeObject(tripRow, toFraction.data).link, error: overHeld?.error },
    ]);
  });

  it("fail the reading of what they are joined to, which a source gives no blob", async () => {
    const queryable = await queryableHolding(north);
    await expect(rowsOf(routeEnds.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).rejects.toThrow(
      "a source gives it no blob",
    );
  });
});
