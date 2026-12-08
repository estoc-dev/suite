import { type EncodedObject, encodeObject, LinkValue, linkOf } from "@estoc/object";
import { type DataOf, integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, recordSchema, type SqliteStore, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { describe, expect, it } from "vitest";
import { CollectionQueryable, memberObjectOf, recordedStatements } from "../../collection/src/index.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { Stretch, TableQueryable, tableOf, type ValuePath } from "../src/index.ts";

const parcel = schema("Parcel", { at: integer(), to: link(), weight: optional(integer()), note: string() });
const parcels = tableOf(parcel);
const records = tableOf(recordSchema);
const other = schema("Other", { at: integer() });

type Parcel = EncodedObject<DataOf<typeof parcel>>;

const utf8 = (text: string) => new TextEncoder().encode(text);
const [here, there] = [utf8("here"), utf8("there")];
const [toHere, toThere] = [new LinkValue(linkOf(here)), new LinkValue(linkOf(there))];

const parcelOf = (data: Partial<DataOf<typeof parcel>>): Parcel =>
  encodeObject(parcel, { at: 0, to: toHere, note: "", ...data });

const recordedParcels = records.linksAt("object").rowsOf(parcel);

const takenParcel = schema("Taken Parcel", { to: link(), parcel: link() });
const takenParcels = recordedParcels.rowsTaking(takenParcel, (row) => ({ to: row.field("to"), parcel: row.link }));

const destination = schema("Destination", { to: link() });
const destinations = parcels.rowsTaking(destination, (row) => ({ to: row.field("to") }));

const newStore = (): SqliteStore => new Store(new BlobsBackend(memoryDatabase()));

const blobsWith = (written: readonly EncodedObject[]) => [
  ...written.map(({ bytes }) => bytes),
  here,
  there,
  ...parcel.blobs,
  ...other.blobs,
];

const hold = (store: Store, ...written: readonly EncodedObject[]) =>
  store.commit({ roots: written.map(({ link }) => link), blobs: blobsWith(written) });

const record = (store: Store, ...written: readonly EncodedObject[]) =>
  store.commit({ statements: written.map(({ link }) => link), blobs: blobsWith(written) });

const linksOf = (rows: readonly EncodedObject[]) => rows.map(({ link }) => link);

const tablesKeptOn = ({ connection }: SqliteStore) =>
  runOn(connection, sql`SELECT name FROM tables.sqlite_schema WHERE type = 'table' AND name <> 'filled'`).map(
    ({ name }) => name,
  );

const varied: readonly Parcel[] = [
  parcelOf({ at: 300, weight: 2, to: toThere }),
  parcelOf({ at: 5, weight: 2, note: "fragile" }),
  parcelOf({ at: 7 }),
  parcelOf({ at: 70_000, weight: 0, to: toThere, note: "Zoë" }),
  parcelOf({ at: 23, weight: 24 }),
];

async function storeOfVaried() {
  const store = newStore();
  await record(store, ...varied, encodeObject(other, { at: 1 }));
  await hold(store, parcelOf({ at: 1 }));
  const snapshot = await store.snapshot();
  const collection = new CollectionQueryable(store).collectionOf(snapshot);
  return { snapshot, collection, queryable: new TableQueryable(store) };
}

describe("the objects of a schema that rows link to", () => {
  it("are those a Record links to, as the rows a collection of the same snapshot gives of the recorded statements", async () => {
    const store = newStore();
    await record(store, ...varied.slice(0, 3), encodeObject(other, { at: 1 }));
    await hold(store, parcelOf({ at: 1 }));
    await record(store, ...varied.slice(3));
    const snapshot = await store.snapshot();
    const collection = recordedStatements.rowsOf(parcel).boundTo(new CollectionQueryable(store).collectionOf(snapshot));
    const queryable = new TableQueryable(store);

    const orders = [["at"], ["weight", "at"], ["to", "at"]] as const;
    for (const by of orders) {
      const ordered = collection.orderedBy(...by);
      const rows = await queryable.rowsOf(snapshot, recordedParcels, by);
      expect(linksOf(rows)).toEqual(linksOf(await ordered.rowsFrom(0, 10)));
      expect(rows).toHaveLength(varied.length);
      expect(linksOf(await queryable.rowsOf(snapshot, recordedParcels, by, new Stretch(1, 3)))).toEqual(
        linksOf(await ordered.rowsFrom(1, 3)),
      );
    }
    expect(await queryable.rowCountOf(snapshot, recordedParcels)).toBe(await collection.memberCount());
  });

  it("are each written to the bytes of the blob it came of", async () => {
    const { snapshot, queryable } = await storeOfVaried();
    const rows = await queryable.rowsOf(snapshot, recordedParcels, ["at"]);
    expect(rows.map(({ bytes }) => bytes)).toEqual(
      varied.toSorted((a, b) => a.data.at - b.data.at).map(({ bytes }) => bytes),
    );
  });

  it("are those of the snapshot read, also once the tables hold what was written after it", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const [first, second] = varied as [Parcel, Parcel];
    await record(store, first);
    await hold(store, second);
    const early = await store.snapshot();
    await record(store, second);
    const late = await store.snapshot();

    expect(linksOf(await queryable.rowsOf(late, recordedParcels, ["at"]))).toEqual(linksOf([second, first]));
    expect(await queryable.rowCountOf(late, recordedParcels)).toBe(2);
    expect(linksOf(await queryable.rowsOf(early, recordedParcels, ["at"]))).toEqual(linksOf([first]));
    expect(await queryable.rowCountOf(early, recordedParcels)).toBe(1);
  });

  it("are found as well by the links that rows taken of others hold", async () => {
    const { snapshot, queryable } = await storeOfVaried();
    const parcelsTaken = takenParcels.linksAt("parcel").rowsOf(parcel);
    expect(linksOf(await queryable.rowsOf(snapshot, parcelsTaken, ["at"]))).toEqual(
      linksOf(await queryable.rowsOf(snapshot, recordedParcels, ["at"])),
    );
  });

  it("are none of a schema that no object linked to names", async () => {
    const { snapshot, queryable } = await storeOfVaried();
    const strangers = takenParcels.linksAt("to").rowsOf(parcel);
    expect(await queryable.rowsOf(snapshot, strangers, [])).toEqual([]);
    expect(await queryable.rowCountOf(snapshot, strangers)).toBe(0);
  });
});

describe("rows taken of others", () => {
  it("take fields of the objects read and the link of each, as the rows a collection takes of the same objects", async () => {
    const { snapshot, collection, queryable } = await storeOfVaried();
    const parcelRead = memberObjectOf(parcel);
    const taken = recordedStatements
      .rowsTaking(takenParcel, { to: parcelRead.field("to"), parcel: parcelRead.link })
      .boundTo(collection);

    const rows = await queryable.rowsOf(snapshot, takenParcels, ["parcel"]);
    expect(linksOf(rows)).toEqual(linksOf(await taken.orderedBy("parcel").rowsFrom(0, 10)));
    expect(rows.map(({ data }) => data.parcel.link).toSorted()).toEqual(linksOf(varied).toSorted());
    expect(await queryable.rowCountOf(snapshot, takenParcels)).toBe(await taken.memberCount());
  });

  it("hold a row once however many rows give it", async () => {
    const { snapshot, queryable } = await storeOfVaried();
    const rows = await queryable.rowsOf(snapshot, destinations, ["to"]);
    expect(rows.map(({ data }) => data.to.link).toSorted()).toEqual([toHere.link, toThere.link].toSorted());
    expect(await queryable.rowCountOf(snapshot, destinations)).toBe(2);
  });

  it("are taken of rows that were taken themselves", async () => {
    const { snapshot, queryable } = await storeOfVaried();
    const reached = takenParcels.rowsTaking(destination, (row) => ({ to: row.field("to") }));
    const rows = await queryable.rowsOf(snapshot, reached, ["to"]);
    expect(rows.map(({ data }) => data.to.link).toSorted()).toEqual([toHere.link, toThere.link].toSorted());
  });

  it("go by the fields asked for, and those equal in them by the other fields", async () => {
    const crate = schema("Crate", { weight: integer(), at: integer(), note: string(), from: link() });
    const load = schema("Load", { weight: integer(), at: integer(), note: string() });
    const loads = tableOf(crate).rowsTaking(load, (row) => ({
      weight: row.field("weight"),
      at: row.field("at"),
      note: row.field("note"),
    }));
    const store = newStore();
    const crates = [
      { weight: 2, at: 9, note: "" },
      { weight: 2, at: 4, note: "b" },
      { weight: 2, at: 4, note: "a" },
      { weight: 1, at: 8, note: "" },
    ].map((data) => encodeObject(crate, { ...data, from: toHere }));
    await store.commit({ roots: linksOf(crates), blobs: [...crates.map(({ bytes }) => bytes), here, ...crate.blobs] });

    const rows = await new TableQueryable(store).rowsOf(await store.snapshot(), loads, ["weight"]);
    expect(rows.map(({ data }) => [data.weight, data.at, data.note])).toEqual([
      [1, 8, ""],
      [2, 4, "a"],
      [2, 4, "b"],
      [2, 9, ""],
    ]);
  });

  it("are not declared with a field that the rows read may leave out", () => {
    const weighed = schema("Weighed", { weight: optional(integer()) });
    expect(() => parcels.rowsTaking(weighed, (row) => ({ weight: row.field("weight") }))).toThrow("may leave out");
  });

  it("are not declared with a path that gives another type than the field takes, which the types refuse as well", () => {
    const moment = schema("Moment", { at: integer() });
    // @ts-expect-error a string is taken for an integer.
    expect(() => parcels.rowsTaking(moment, (row) => ({ at: row.field("note") }))).toThrow(
      "gives string, and the row takes integer",
    );
    // @ts-expect-error a link is taken for an integer.
    expect(() => parcels.rowsTaking(moment, (row) => ({ at: row.link }))).toThrow(
      "gives link, and the row takes integer",
    );
  });

  it("are not declared with no path for a field, which the types refuse as well", () => {
    // @ts-expect-error no path is given for `parcel`.
    expect(() => parcels.rowsTaking(takenParcel, (row) => ({ to: row.field("to") }))).toThrow(
      "no path is given for the field parcel",
    );
  });

  it("are not declared with a path for a field that their schema has not", () => {
    expect(() => parcels.rowsTaking(destination, (row) => ({ to: row.field("to"), at: row.field("at") }))).toThrow(
      "a path is given for at",
    );
  });

  it("are not declared with a path along a field that the rows read have not, which the types refuse as well", () => {
    // @ts-expect-error a parcel has no field `from`.
    expect(() => parcels.rowsTaking(destination, (row) => ({ to: row.field("from") }))).toThrow("has no field from");
  });

  it("are not declared of a schema with no fields", () => {
    expect(() => parcels.rowsTaking(schema("Nothing", {}), () => ({}))).toThrow("read nothing");
  });

  it("take no link of rows that were taken themselves, which the types refuse as well where the path is asked of those rows", () => {
    // @ts-expect-error rows taken of others are no objects of the store.
    expect(() => destinations.rowsTaking(destination, (row) => ({ to: row.link }))).toThrow(
      "no path is given for the field to",
    );
    let linkOfParcel!: ValuePath<LinkValue<unknown>>;
    parcels.rowsTaking(takenParcel, (row) => {
      linkOfParcel = row.link;
      return { to: row.field("to"), parcel: row.link };
    });
    expect(() => destinations.rowsTaking(destination, () => ({ to: linkOfParcel }))).toThrow(
      "those rows are no objects of the store",
    );
  });
});

describe("rows where a field holds a value", () => {
  it("are those of the rows compared that hold it, as the rows a collection gives where the field holds it", async () => {
    const { snapshot, collection, queryable } = await storeOfVaried();
    const recorded = recordedStatements.rowsOf(parcel).boundTo(collection);
    const linksIn = async (rows: typeof recordedParcels) => linksOf(await queryable.rowsOf(snapshot, rows, ["at"]));
    const linksAmong = async (rows: typeof recorded) => linksOf(await rows.orderedBy("at").rowsFrom(0, 10));

    expect(await linksIn(recordedParcels.rowsWhere("to", toThere))).toEqual(
      await linksAmong(recorded.rowsWhere("to", toThere)),
    );
    expect(await linksIn(recordedParcels.rowsWhere("note", "Zoë"))).toEqual(
      await linksAmong(recorded.rowsWhere("note", "Zoë")),
    );
    expect(await linksIn(recordedParcels.rowsWhere("weight", 2))).toEqual(
      await linksAmong(recorded.rowsWhere("weight", 2)),
    );
    expect(await linksIn(recordedParcels.rowsWhere("to", toThere))).toHaveLength(2);
    expect(await linksIn(recordedParcels.rowsWhere("at", 24))).toEqual([]);
    expect(await queryable.rowCountOf(snapshot, recordedParcels.rowsWhere("weight", 2))).toBe(2);
  });

  it("are objects where the rows compared are, so the link of each is taken", async () => {
    const { snapshot, queryable } = await storeOfVaried();
    const takenThere = recordedParcels
      .rowsWhere("to", toThere)
      .rowsTaking(takenParcel, (row) => ({ to: row.field("to"), parcel: row.link }));
    const rows = await queryable.rowsOf(snapshot, takenThere, ["parcel"]);
    expect(rows.map(({ data }) => data.parcel.link).toSorted()).toEqual(
      linksOf(varied.filter(({ data }) => data.to.link === toThere.link)).toSorted(),
    );
  });

  it("are those of rows taken of others that hold it", async () => {
    const { snapshot, queryable } = await storeOfVaried();
    const rows = await queryable.rowsOf(snapshot, destinations.rowsWhere("to", toThere), []);
    expect(rows.map(({ data }) => data.to.link)).toEqual([toThere.link]);
  });

  it("are not declared with a field that the rows compared have not, which the types refuse as well", () => {
    // @ts-expect-error a parcel has no field `from`.
    expect(() => parcels.rowsWhere("from", toHere)).toThrow("has no field from");
  });
});

describe("rows of a schema with two fields named alike", () => {
  const cased = schema("Cased", { value: integer(), VALUE: integer() });
  const accented = schema("Accented", { é: integer(), É: integer() });

  it("are not declared where the names differ in the case of ASCII letters alone, of a table or taken of others", () => {
    const refusal = "Cased has the fields VALUE and value, which are one column of a table";
    expect(() => tableOf(cased)).toThrow(refusal);
    expect(() => records.linksAt("object").rowsOf(cased)).toThrow(refusal);
    expect(() => parcels.rowsTaking(cased, (row) => ({ value: row.field("at"), VALUE: row.field("at") }))).toThrow(
      refusal,
    );
  });

  it("hold each field apart where the names differ in the case of other letters", async () => {
    const store = newStore();
    const written = encodeObject(accented, { é: 1, É: 2 });
    await store.commit({ roots: [written.link], blobs: [written.bytes, ...accented.blobs] });
    const snapshot = await store.snapshot();
    const queryable = new TableQueryable(store);
    const swapped = tableOf(accented).rowsTaking(accented, (row) => ({ é: row.field("É"), É: row.field("é") }));

    expect(linksOf(await queryable.rowsOf(snapshot, tableOf(accented), ["É"]))).toEqual([written.link]);
    expect(await queryable.rowCountOf(snapshot, tableOf(accented).rowsWhere("É", 2))).toBe(1);
    expect(await queryable.rowCountOf(snapshot, tableOf(accented).rowsWhere("É", 1))).toBe(0);
    expect((await queryable.rowsOf(snapshot, swapped, ["é"])).map(({ data }) => data)).toEqual([{ é: 2, É: 1 }]);
  });
});

describe("the rows read of a queryable", () => {
  it("are refused on a snapshot of another store", async () => {
    const snapshot = await newStore().snapshot();
    const queryable = new TableQueryable(newStore());
    await expect(queryable.rowsOf(snapshot, takenParcels, [])).rejects.toThrow("the snapshot is of another store");
    await expect(queryable.rowCountOf(snapshot, takenParcels)).rejects.toThrow("the snapshot is of another store");
  });
});

describe("a table that rows read", () => {
  it("is made as the rows are first read, also where they are taken of rows that others link to", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await record(store, ...varied);
    expect(tablesKeptOn(store)).toEqual([]);
    await queryable.rowsOf(await store.snapshot(), takenParcels, []);
    expect(tablesKeptOn(store).toSorted()).toEqual([parcels.definition.link, records.definition.link].toSorted());
  });
});
