import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  objectFormat,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import { link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, expectTypeOf, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  anyMemberObject,
  CollectionQueryable,
  heldBlobs,
  indexOver,
  memberObjectOf,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf, functionGiving, indexOverRows } from "./objects.ts";

const place = schema("Place", { city: string() });
const route = schema("Route", { from: link(), to: link() });
const trip = schema("Trip", { name: string(), route: link() });
const schemas = [place, route, trip].flatMap(({ blobs }) => blobs);

const tripRow = schema("Trip Row", { name: string(), stop: link() });
const memberTrip = memberObjectOf(trip);
const trips = heldBlobs.rowsTaking(tripRow, { name: memberTrip.field("name"), stop: memberTrip.field("route") });
const stops = trips.rowsOfEachLinkFrom("stop");

const lisbon = encodeObject(place, { city: "Lisbon" });
const porto = encodeObject(place, { city: "Porto" });
const faro = encodeObject(place, { city: "Faro" });
const northward = encodeObject(route, { from: new LinkValue(lisbon.link), to: new LinkValue(porto.link) });
const southward = encodeObject(route, { from: new LinkValue(lisbon.link), to: new LinkValue(faro.link) });
const north = encodeObject(trip, { name: "north", route: new LinkValue(northward.link) });
const south = encodeObject(trip, { name: "south", route: new LinkValue(southward.link) });
const places = [lisbon, porto, faro];

const batchOf = (...objects: readonly EncodedObject[]) => ({
  roots: objects.map(({ link }) => link),
  blobs: [...[...objects, northward, southward, ...places].map(({ bytes }) => bytes), ...schemas],
});

async function queryableHolding(...objects: readonly EncodedObject[]): Promise<CollectionQueryable> {
  const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())));
  await queryable.store.commit(batchOf(...objects));
  return queryable;
}

async function rowsOf<F extends ValueMap>(rows: AsyncIterable<EncodedObject<F>>): Promise<F[]> {
  const listed: F[] = [];
  for await (const { data } of rows) listed.push(data);
  return listed;
}

type RowOf<C> = C extends UniformCollection<infer F> ? F : never;

type Stop = { readonly name: string; readonly stop: LinkValue<unknown> };

const stopsIn = async (queryable: CollectionQueryable, index: UniformCollection<Stop>, name: string) =>
  (await rowsOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot()))))
    .filter((row) => row.name === name)
    .map(({ stop }) => stop.link)
    .sort();

const linksWrittenIn = (bytes: Uint8Array): Link<unknown>[] => [...objectFormat.links(objectFormat.decode(bytes))];

describe("the rows of an index of each link from what a field links to", () => {
  it("are one of each link written in the object linked to, that of its schema among them, with the other fields as they are", async () => {
    const queryable = await queryableHolding(north, south);
    const rows = stops.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(await stopsIn(queryable, stops, "north")).toEqual([route.link, lisbon.link, porto.link].sort());
    expect(await stopsIn(queryable, stops, "south")).toEqual([route.link, lisbon.link, faro.link].sort());
    expect(await rowsOf(rows)).toHaveLength(6);
    expect(await failuresOf(stops.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
  });

  it("are none of a row that links to a blob that is not an object", async () => {
    const image = new TextEncoder().encode("an image");
    const pictured = encodeObject(trip, { name: "pictured", route: new LinkValue(linkOf(image)) });
    const queryable = await queryableHolding(north);
    await queryable.store.commit({ roots: [pictured.link], blobs: [pictured.bytes, image] });
    expect(
      (await rowsOf(trips.boundTo(queryable.collectionOf(await queryable.store.snapshot()))))
        .map(({ name }) => name)
        .sort(),
    ).toEqual(["north", "pictured"]);
    expect(
      (await rowsOf(stops.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(({ name }) => name),
    ).not.toContain("pictured");
  });

  it("are one of a link that the object holds twice", async () => {
    const around = encodeObject(route, { from: new LinkValue(lisbon.link), to: new LinkValue(lisbon.link) });
    const round = encodeObject(trip, { name: "round", route: new LinkValue(around.link) });
    const queryable = await queryableHolding(north);
    await queryable.store.commit({ roots: [round.link], blobs: [round.bytes, around.bytes] });
    expect(await stopsIn(queryable, stops, "round")).toEqual([route.link, lisbon.link].sort());
  });

  it("are the links written in an object where the field holds its own link, and none of a blob that is not an object", async () => {
    const linked = schema("Linked", { source: link(), target: link() });
    const links = heldBlobs
      .rowsTaking(linked, {
        source: anyMemberObject.link,
        target: anyMemberObject.link,
      })
      .rowsOfEachLinkFrom("target");
    const image = new TextEncoder().encode("an image");
    const queryable = await queryableHolding(north);
    await queryable.store.commit({ roots: [linkOf(image)], blobs: [image] });
    const rows = await rowsOf(links.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    const targetsFrom = (source: Link<unknown>) =>
      rows.filter((row) => row.source.link === source).map(({ target }) => target.link);
    expect(targetsFrom(north.link).sort()).toEqual([trip.link, northward.link].sort());
    expect(targetsFrom(lisbon.link)).toEqual([place.link]);
    expect(targetsFrom(linkOf(image))).toEqual([]);
  });

  it("are of what is two links away where they are asked of one field twice", async () => {
    const queryable = await queryableHolding(north);
    const twoAway = [...new Set([...linksWrittenIn(route.bytes), place.link])].sort();
    expect(await stopsIn(queryable, stops.rowsOfEachLinkFrom("stop"), "north")).toEqual(twoAway);
  });

  it("are every pairing where they are asked of two fields", async () => {
    const pair = schema("Pair", { left: link(), right: link() });
    const memberRoute = memberObjectOf(route);
    const pairs = heldBlobs
      .rowsTaking(pair, { left: memberRoute.link, right: memberRoute.link })
      .rowsOfEachLinkFrom("left")
      .rowsOfEachLinkFrom("right");
    const queryable = await queryableHolding(north);
    const written = [route.link, lisbon.link, porto.link];
    const pairings = written.flatMap((left) => written.map((right) => `${left} ${right}`));
    const listed = (await rowsOf(pairs.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(
      ({ left, right }) => `${left.link} ${right.link}`,
    );
    expect(listed.sort()).toEqual(pairings.sort());
  });

  it("are filtered and taken links of as the rows of any index are", async () => {
    const queryable = await queryableHolding(north, south);
    const toPorto = stops.rowsWhere("stop", new LinkValue(porto.link));
    expect(
      (await rowsOf(toPorto.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(({ name }) => name),
    ).toEqual(["north"]);
    const cities = stops.linksAt("stop").rowsTaking(place, { city: memberObjectOf(place).field("city") });
    expect(
      (await rowsOf(cities.boundTo(queryable.collectionOf(await queryable.store.snapshot()))))
        .map(({ city }) => city)
        .sort(),
    ).toEqual(["Faro", "Lisbon", "Porto"]);
  });

  it("are rows of the schema of the index read, with a link to anything under the field", () => {
    const named = schema("Named", { name: string(), schema: link<Schema>() });
    const schemaNames = heldBlobs.rowsTaking(named, { name: memberTrip.field("name"), schema: memberTrip.schema });
    const linked = schemaNames.rowsOfEachLinkFrom("schema");
    expect(linked.rowSchema).toBe(schemaNames.rowSchema);
    expectTypeOf<RowOf<typeof linked>>().toEqualTypeOf<{
      readonly name: string;
      readonly schema: LinkValue<unknown>;
    }>();
  });

  it("hold a link to anything under every field that holds a link, and what the rows read hold under the others", () => {
    const numbered = schema("Numbered", { 10: link<Schema>(), named: link<Schema>(), title: string() });
    const linked = heldBlobs
      .rowsTaking(numbered, {
        10: memberTrip.schema,
        named: memberTrip.schema,
        title: memberTrip.field("name"),
      })
      .rowsOfEachLinkFrom("10");
    expectTypeOf<RowOf<typeof linked>>().toEqualTypeOf<{
      readonly 10: LinkValue<unknown>;
      readonly named: LinkValue<unknown>;
      readonly title: string;
    }>();
  });

  it("hold a link to anything under a field whose name is put together where the index is made", () => {
    const rowsWithField = (field: string) => {
      const fields = schema("Named Fields", { [field]: link<Schema>() });
      return heldBlobs.rowsTaking(fields, { [field]: memberTrip.schema });
    };
    const linkedAt = (slot: number) => rowsWithField(`stop${slot}`).rowsOfEachLinkFrom(`stop${slot}`);
    type Linked = RowOf<ReturnType<typeof linkedAt>>;
    expectTypeOf<Linked[string]>().toEqualTypeOf<LinkValue<unknown>>();
    expectTypeOf<Linked[number]>().toEqualTypeOf<LinkValue<unknown>>();
  });

  it("hold in a later snapshot those of what was written since", async () => {
    const queryable = await queryableHolding(north);
    expect(await stopsIn(queryable, stops, "south")).toEqual([]);
    await queryable.store.commit(batchOf(south));
    expect(await stopsIn(queryable, stops, "south")).toEqual([route.link, lisbon.link, faro.link].sort());
    expect(await stopsIn(queryable, stops, "north")).toEqual([route.link, lisbon.link, porto.link].sort());
  });

  it("have no definition, where the index read has one", () => {
    expect(trips.definition).toBeDefined();
    expectTypeOf(stops).not.toHaveProperty("definition");
  });

  it("are refused where the rows have no such field", () => {
    const stopped = indexOver(
      trips,
      functionGiving(schema("Stopped", { stop: link() }), () => []),
    );
    // why: the compiler takes a name typed as a string where every field of the rows is a link.
    const misspelled: string = "stpo";
    expect(() => stopped.rowsOfEachLinkFrom(misspelled)).toThrow("a row of Stopped may hold no link under stpo");
  });

  it("are refused where the field is not a link", () => {
    // @ts-expect-error: a string links to nothing.
    expect(() => trips.rowsOfEachLinkFrom("name")).toThrow("a row of Trip Row may hold no link under name");
  });

  it("are refused where a row may leave the field out", () => {
    const noted = schema("Noted", { name: string(), stop: optional(link()) });
    const notedTrips = indexOverRows(trips, noted, ({ data: { name } }) => [{ name }]);
    // @ts-expect-error: a row that leaves the field out links to nothing.
    expect(() => notedTrips.rowsOfEachLinkFrom("stop")).toThrow("a row of Noted may hold no link under stop");
  });
});

const closureStops = trips.rowsOfEachInClosureAt("stop");

describe("the rows of an index of each blob in the closure of what a field links to", () => {
  it("are one of each blob in the closure, the blob linked to and the schemas among them, with the other fields as they are", async () => {
    const queryable = await queryableHolding(north, south);
    const shared = [route.link, ...linksWrittenIn(route.bytes), lisbon.link, place.link];
    expect(await stopsIn(queryable, closureStops, "north")).toEqual(
      [...new Set([northward.link, porto.link, ...shared])].sort(),
    );
    expect(await stopsIn(queryable, closureStops, "south")).toEqual(
      [...new Set([southward.link, faro.link, ...shared])].sort(),
    );
    expect(await failuresOf(closureStops.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(
      [],
    );
  });

  it("are one, of the blob itself, where the field links to a blob that is not an object", async () => {
    const image = new TextEncoder().encode("an image");
    const pictured = encodeObject(trip, { name: "pictured", route: new LinkValue(linkOf(image)) });
    const queryable = await queryableHolding(north);
    await queryable.store.commit({ roots: [pictured.link], blobs: [pictured.bytes, image] });
    expect(await stopsIn(queryable, closureStops, "pictured")).toEqual([linkOf(image)]);
  });

  it("are the closure of an object where the field holds its own link", async () => {
    const own = schema("Own", { root: link(), member: link() });
    const members = heldBlobs
      .rowsTaking(own, { root: memberTrip.link, member: memberTrip.link })
      .rowsOfEachInClosureAt("member");
    const queryable = await queryableHolding(north);
    const rows = await rowsOf(members.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    expect(new Set(rows.map(({ root }) => root.link))).toEqual(new Set([north.link]));
    expect(rows.map(({ member }) => member.link)).toContain(north.link);
    expect(rows.map(({ member }) => member.link)).toContain(porto.link);
  });

  it("are rows of the schema of the index read, with a link to anything under every field that holds a link", () => {
    const named = schema("Named", { name: string(), schema: link<Schema>() });
    const schemaNames = heldBlobs.rowsTaking(named, { name: memberTrip.field("name"), schema: memberTrip.schema });
    const linked = schemaNames.rowsOfEachInClosureAt("schema");
    expect(linked.rowSchema).toBe(schemaNames.rowSchema);
    expectTypeOf<RowOf<typeof linked>>().toEqualTypeOf<{
      readonly name: string;
      readonly schema: LinkValue<unknown>;
    }>();
  });

  it("hold in a later snapshot those of what was written since", async () => {
    const queryable = await queryableHolding(north);
    expect(await stopsIn(queryable, closureStops, "south")).toEqual([]);
    await queryable.store.commit(batchOf(south));
    expect(await stopsIn(queryable, closureStops, "south")).toContain(faro.link);
  });

  it("have no definition, where the index read has one", () => {
    expectTypeOf(closureStops).not.toHaveProperty("definition");
  });

  it("are refused where the field is not a link", () => {
    // @ts-expect-error: a string links to nothing.
    expect(() => trips.rowsOfEachInClosureAt("name")).toThrow("a row of Trip Row may hold no link under name");
  });
});
