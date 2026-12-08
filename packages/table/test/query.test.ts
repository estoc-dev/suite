import { type EncodedObject, encodeObject, LinkValue, linkOf } from "@estoc/object";
import { type DataOf, integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, recordSchema, type SqliteStore, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { describe, expect, it } from "vitest";
import { CollectionQueryable, memberObjectOf, recordedStatements } from "../../collection/src/index.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { rowsSelecting, Stretch, TableQueryable, tableOf } from "../src/index.ts";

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

const recordedParcels = rowsSelecting(parcel)`
  SELECT p.* FROM ${parcels} p
  WHERE EXISTS (SELECT 1 FROM ${records} r WHERE r.object = p._source)`;

const destination = schema("Destination", { to: link() });
const destinations = rowsSelecting(destination)`SELECT p."to" FROM ${parcels} p`;

const reached = rowsSelecting(destination)`SELECT r."to" FROM ${recordedParcels} r`;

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

describe("the rows of a query", () => {
  it("are the objects of a schema that a Record links to, as the rows a collection of the same snapshot gives of the recorded statements", async () => {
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

  it("take fields of the objects read and the link of each, as the rows a collection takes of the same objects", async () => {
    const taken = schema("Taken Parcel", { to: link(), parcel: link() });
    const parcelRead = memberObjectOf(parcel);
    const store = newStore();
    await record(store, ...varied, encodeObject(other, { at: 1 }));
    await hold(store, parcelOf({ at: 1 }));
    const snapshot = await store.snapshot();
    const collection = recordedStatements
      .rowsTaking(taken, { to: parcelRead.field("to"), parcel: parcelRead.link })
      .boundTo(new CollectionQueryable(store).collectionOf(snapshot));
    const query = rowsSelecting(taken)`
      SELECT p."to", p._source AS parcel FROM ${parcels} p
      WHERE EXISTS (SELECT 1 FROM ${records} r WHERE r.object = p._source)`;

    const rows = await new TableQueryable(store).rowsOf(snapshot, query, ["parcel"]);
    expect(linksOf(rows)).toEqual(linksOf(await collection.orderedBy("parcel").rowsFrom(0, 10)));
    expect(rows.map(({ data }) => data.parcel.link).toSorted()).toEqual(linksOf(varied).toSorted());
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

  it("hold a row once however often the text gives it", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await hold(store, ...varied);
    const snapshot = await store.snapshot();

    const rows = await queryable.rowsOf(snapshot, destinations, ["to"]);
    expect(rows.map(({ data }) => data.to.link).toSorted()).toEqual([toHere.link, toThere.link].toSorted());
    expect(await queryable.rowCountOf(snapshot, destinations)).toBe(2);
  });

  it("go by the fields asked for, and those equal in them by the other fields", async () => {
    const store = newStore();
    const weighed = [
      parcelOf({ at: 9, weight: 2 }),
      parcelOf({ at: 4, weight: 2, note: "b" }),
      parcelOf({ at: 4, weight: 2, note: "a" }),
      parcelOf({ at: 8, weight: 1 }),
      parcelOf({ at: 1 }),
    ];
    await hold(store, ...weighed);
    const all = rowsSelecting(parcel)`SELECT * FROM ${parcels}`;
    const rows = await new TableQueryable(store).rowsOf(await store.snapshot(), all, ["weight"]);
    expect(rows.map(({ data }) => [data.weight, data.at, data.note])).toEqual([
      [undefined, 1, ""],
      [1, 8, ""],
      [2, 4, "a"],
      [2, 4, "b"],
      [2, 9, ""],
    ]);
  });

  it("are those that hold a value put into the text", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await hold(store, ...varied);
    const snapshot = await store.snapshot();
    const parcelsTo = (to: typeof toHere) => rowsSelecting(parcel)`SELECT * FROM ${parcels} p WHERE p."to" = ${to}`;
    const parcelsNoted = (note: string) => rowsSelecting(parcel)`SELECT * FROM ${parcels} p WHERE p.note = ${note}`;
    const parcelsAt = (at: number) => rowsSelecting(parcel)`SELECT * FROM ${parcels} p WHERE p.at = ${at}`;

    const atsOf = async (query: ReturnType<typeof parcelsTo>) =>
      (await queryable.rowsOf(snapshot, query, ["at"])).map(({ data }) => data.at);
    expect(await atsOf(parcelsTo(toThere))).toEqual([300, 70_000]);
    expect(await atsOf(parcelsNoted("Zoë"))).toEqual([70_000]);
    expect(await atsOf(parcelsAt(23))).toEqual([23]);
    expect(await atsOf(parcelsAt(24))).toEqual([]);
  });

  it("are read of a query put into another, which is given the fields of its rows alone", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await record(store, ...varied.slice(0, 2));
    await hold(store, ...varied.slice(2));
    const snapshot = await store.snapshot();
    const sources = rowsSelecting(destination)`SELECT r._source AS "to" FROM ${recordedParcels} r`;

    const rows = await queryable.rowsOf(snapshot, reached, ["to"]);
    expect(rows.map(({ data }) => data.to.link).toSorted()).toEqual([toHere.link, toThere.link].toSorted());
    await expect(queryable.rowsOf(snapshot, sources, [])).rejects.toThrow("_source");
  });

  it("are refused where the text gives under a field what is not a value written to bytes", async () => {
    const store = newStore();
    await hold(store, ...varied);
    const count = schema("Count", { parcels: integer() });
    const counted = rowsSelecting(count)`SELECT count(*) AS parcels FROM ${parcels}`;
    await expect(new TableQueryable(store).rowsOf(await store.snapshot(), counted, [])).rejects.toThrow(
      "no value written to bytes",
    );
  });

  it("are refused where one does not fit the schema of the rows", async () => {
    const store = newStore();
    await hold(store, ...varied);
    const moment = schema("Moment", { at: integer() });
    const noted = rowsSelecting(moment)`SELECT p.note AS at FROM ${parcels} p`;
    await expect(new TableQueryable(store).rowsOf(await store.snapshot(), noted, [])).rejects.toThrow(
      "does not fit its schema",
    );
  });

  it("are refused where the text gives no column for a field", async () => {
    const store = newStore();
    await hold(store, ...varied);
    const moment = schema("Moment", { at: integer(), until: optional(integer()) });
    const begun = rowsSelecting(moment)`SELECT p.at FROM ${parcels} p`;
    await expect(new TableQueryable(store).rowsOf(await store.snapshot(), begun, [])).rejects.toThrow("until");
  });

  it("are refused on a snapshot of another store", async () => {
    const snapshot = await newStore().snapshot();
    const queryable = new TableQueryable(newStore());
    await expect(queryable.rowsOf(snapshot, recordedParcels, [])).rejects.toThrow("the snapshot is of another store");
    await expect(queryable.rowCountOf(snapshot, recordedParcels)).rejects.toThrow("the snapshot is of another store");
  });
});

describe("a table that a query reads", () => {
  it("is made as the query is first read, also where the query is put into another", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await record(store, ...varied);
    expect(tablesKeptOn(store)).toEqual([]);
    await queryable.rowsOf(await store.snapshot(), reached, []);
    expect(tablesKeptOn(store).toSorted()).toEqual([parcels.definition.link, records.definition.link].toSorted());
  });
});
