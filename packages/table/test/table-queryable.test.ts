import { type EncodedObject, encodeObject, encodeValue, LinkValue, linkOf } from "@estoc/object";
import { heldBlobs } from "@estoc/query";
import { type DataOf, integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, recordSchema, type SqliteStore, Store } from "@estoc/store";
import { quoted, runOn, sql } from "@estoc/store/sqlite";
import { describe, expect, it, vi } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { TableQueryable } from "../src/index.ts";

const card = schema("Card", { at: integer(), to: link(), name: string() });
const cards = heldBlobs.rowsOf(card);
const other = schema("Other", { at: integer() });

type Card = EncodedObject<DataOf<typeof card>>;

const here = new TextEncoder().encode("here");

const cardOf = (data: Partial<DataOf<typeof card>>): Card =>
  encodeObject(card, { at: 0, to: new LinkValue(linkOf(here)), name: "", ...data });

const newStore = (): SqliteStore => new Store(new BlobsBackend(memoryDatabase()));

const blobsWith = (written: readonly EncodedObject[]) => [
  ...written.map(({ bytes }) => bytes),
  here,
  ...card.blobs,
  ...other.blobs,
];

const hold = (store: Store, ...written: readonly EncodedObject[]) =>
  store.commit({ roots: written.map(({ link }) => link), blobs: blobsWith(written) });

const record = (store: Store, ...written: readonly EncodedObject[]) =>
  store.commit({ statements: written.map(({ link }) => link), blobs: blobsWith(written) });

const tablesKeptOn = ({ connection }: SqliteStore) =>
  runOn(connection, sql`SELECT name FROM tables.sqlite_schema WHERE type = 'table' AND name <> 'filled'`).map(
    ({ name }) => name as string,
  );

const varied: readonly Card[] = [cardOf({ at: 300 }), cardOf({ at: 5 }), cardOf({ at: 23 })];

describe("the rows a table queryable reads", () => {
  it("go by a string in the order of the bytes it is written to, the shorter first", async () => {
    const store = newStore();
    const names = ["alice", "Bob", "Al", "Zoë", "Bobby", "Alice"];
    await hold(store, ...names.map((name) => cardOf({ name })));
    const rows = await new TableQueryable(store).rowsOf(await store.snapshot(), cards, ["name"]);
    expect(rows.map(({ data }) => data.name)).toEqual(["Al", "Bob", "Zoë", "Alice", "Bobby", "alice"]);
  });

  it("go by an integer in the order of the bytes it is written to, those below zero last and the least of them at the end", async () => {
    const store = newStore();
    await hold(store, ...[-24, 24, -1, 0, -2, 1].map((at) => cardOf({ at })));
    const rows = await new TableQueryable(store).rowsOf(await store.snapshot(), cards, ["at"]);
    expect(rows.map(({ data }) => data.at)).toEqual([0, 1, 24, -1, -2, -24]);
  });

  it("go by the fields asked for where they are taken of others, and those equal in them by the other fields", async () => {
    const crate = schema("Crate", { weight: integer(), at: integer(), note: string(), from: link() });
    const load = schema("Load", { weight: integer(), at: integer(), note: string() });
    const loads = heldBlobs
      .rowsOf(crate)
      .rowsTaking(load)
      .field("note", "note")
      .field("weight", "weight")
      .field("at", "at")
      .rows();
    const store = newStore();
    const crates = [
      { weight: 2, at: 9, note: "" },
      { weight: 2, at: 4, note: "b" },
      { weight: 2, at: 4, note: "a" },
      { weight: 1, at: 8, note: "" },
    ].map((data) => encodeObject(crate, { ...data, from: new LinkValue(linkOf(here)) }));
    await store.commit({
      roots: crates.map(({ link }) => link),
      blobs: [...crates.map(({ bytes }) => bytes), here, ...crate.blobs],
    });

    const rows = await new TableQueryable(store).rowsOf(await store.snapshot(), loads, ["weight"]);
    expect(rows.map(({ data }) => [data.weight, data.at, data.note])).toEqual([
      [1, 8, ""],
      [2, 4, "a"],
      [2, 4, "b"],
      [2, 9, ""],
    ]);
  });

  it("are refused where the file holds under a field another value than the blob does", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await hold(store, cardOf({ at: 5 }));
    const snapshot = await store.snapshot();
    await queryable.rowsOf(snapshot, cards, []);
    const [table] = tablesKeptOn(store) as [string];
    runOn(store.connection, sql`UPDATE tables.${quoted(table)} SET "at" = ${encodeValue(6)}`);
    await expect(queryable.rowsOf(snapshot, cards, [])).rejects.toThrow("is another blob");
  });

  it("are refused of a schema with two fields named alike but for the case of ASCII letters, and no table is made", async () => {
    const cased = schema("Cased", { value: integer(), VALUE: integer() });
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const refusal = "Cased has the fields VALUE and value, which are one column of a table";
    const linked = heldBlobs.rowsOf(recordSchema).linksAt("object").rowsOf(cased);
    const taken = cards.rowsTaking(cased).field("value", "at").field("VALUE", "at").rows();

    for (const rows of [heldBlobs.rowsOf(cased), linked, taken, taken.rowsWhere("value", 1)]) {
      await expect(queryable.rowsOf(snapshot, rows, [])).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, rows)).rejects.toThrow(refusal);
    }
    const linkedByCased = heldBlobs.rowsOf(cased).rowsTaking(schema("Count", { count: integer() }));
    await expect(queryable.rowCountOf(snapshot, linkedByCased.field("count", "value").rows())).rejects.toThrow(refusal);
    expect(tablesKeptOn(store)).toEqual([]);
  });
});

describe("a table", () => {
  it("is made as it is first read, and not as rows are declared or as an object of its schema is written", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await hold(store, ...varied, encodeObject(other, { at: 1 }));
    heldBlobs.rowsOf(other);
    expect(tablesKeptOn(store)).toEqual([]);
    await queryable.rowsOf(await store.snapshot(), cards, []);
    expect(tablesKeptOn(store)).toHaveLength(1);
  });

  it("is one for rows declared again of the same schema", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await hold(store, ...varied);
    const snapshot = await store.snapshot();
    const rows = await queryable.rowsOf(snapshot, cards, ["at"]);
    expect(await queryable.rowsOf(snapshot, heldBlobs.rowsOf(card), ["at"])).toEqual(rows);
    expect(tablesKeptOn(store)).toHaveLength(1);
  });

  it("is made for each schema read, also where rows are taken of those that others link to", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await record(store, ...varied);
    const moment = schema("Moment", { at: integer() });
    const moments = heldBlobs.rowsOf(recordSchema).linksAt("object").rowsOf(card).rowsTaking(moment);
    await queryable.rowsOf(await store.snapshot(), moments.field("at", "at").rows(), []);
    expect(tablesKeptOn(store)).toHaveLength(2);
  });

  it("is filled with the blobs written since it was last filled, each read once, and with none on a snapshot it holds", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const [first, second, third] = varied as [Card, Card, Card];
    const blobsRead = vi.spyOn(store, "get");
    const countReadBy = async (read: () => Promise<unknown>) => {
      blobsRead.mockClear();
      await read();
      return blobsRead.mock.calls.length;
    };

    const early = await store.snapshotAt(await hold(store, first));
    const blobCount = await hold(store, second);
    const middle = await store.snapshotAt(blobCount);
    expect(await countReadBy(() => queryable.rowsOf(middle, cards, []))).toBe(blobCount);
    expect(await countReadBy(() => queryable.rowsOf(middle, cards, ["at"]))).toBe(0);
    expect(await countReadBy(() => queryable.rowsOf(early, cards, []))).toBe(0);

    const late = await store.snapshotAt(await hold(store, third));
    expect(await countReadBy(() => queryable.rowsOf(late, cards, []))).toBe(late.blobCount - blobCount);
    expect(await countReadBy(() => queryable.rowsOf(late, heldBlobs.rowsOf(other), []))).toBe(late.blobCount);
  });
});
