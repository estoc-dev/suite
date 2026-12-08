import {
  type EncodedObject,
  encodeObject,
  encodeSchema,
  encodeValue,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  rootSchema,
  setOf,
} from "@estoc/object";
import { any, array, boolean, bytes, type DataOf, integer, link, optional, schema, set, string } from "@estoc/schema";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { quoted, runOn, sql } from "@estoc/store/sqlite";
import { describe, expect, it, vi } from "vitest";
import { CollectionQueryable, heldObjectsOf } from "../../collection/src/index.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { Stretch, TableQueryable, tableOf } from "../src/index.ts";

const card = schema("Card", {
  at: integer(),
  to: link(),
  isOpen: boolean(),
  name: string(),
  seal: optional(bytes()),
  rank: optional(integer()),
  tags: set(string()),
  lines: array(integer()),
  extra: optional(any()),
});
const cards = tableOf(card);
const other = schema("Other", { at: integer() });

type Card = EncodedObject<DataOf<typeof card>>;

const utf8 = (text: string) => new TextEncoder().encode(text);
const [here, there] = [utf8("here"), utf8("there")];

const cardOf = (data: Partial<DataOf<typeof card>>): Card =>
  encodeObject(card, {
    at: 0,
    to: new LinkValue(linkOf(here)),
    isOpen: false,
    name: "",
    tags: setOf<string>([]),
    lines: [],
    ...data,
  });

const newStore = (): SqliteStore => new Store(new BlobsBackend(memoryDatabase()));

const write = (store: Store, ...written: readonly { readonly bytes: Uint8Array }[]) =>
  store.commit({
    roots: written.map(({ bytes }) => linkOf(bytes)),
    blobs: [...written.map(({ bytes }) => bytes), here, there, ...card.blobs, ...other.blobs],
  });

const linksOf = (rows: readonly EncodedObject[]) => rows.map(({ link }) => link);

const tablesKeptOn = ({ connection }: SqliteStore) =>
  runOn(connection, sql`SELECT name FROM tables.sqlite_schema WHERE type = 'table' AND name <> 'filled'`).map(
    ({ name }) => name,
  );

const varied: readonly Card[] = [
  cardOf({ at: 300, rank: 2, to: new LinkValue(linkOf(there)) }),
  cardOf({ at: 5, rank: 2 }),
  cardOf({ at: 5, isOpen: true }),
  cardOf({ at: 70_000, rank: 0, name: "Zoë", seal: Uint8Array.of(0, 255), tags: setOf(["b", "a"]), lines: [3, 1, 3] }),
  cardOf({ at: 2 ** 40, rank: 24, extra: { nested: [{ deep: new LinkValue(linkOf(there)) }, "text", 7] } }),
  cardOf({ at: 23, rank: 2, extra: false }),
];

describe("the rows of a table of a schema", () => {
  it("are the objects that name the schema and fit it, and go by counts, links, booleans and absent values as the rows of a collection of the same snapshot do", async () => {
    const store = newStore();
    const misfit = { bytes: objectFormat.encode(new ObjectValue(card.link, { at: "soon" })) };
    await write(store, ...varied.slice(0, 3), encodeObject(other, { at: 1 }), misfit, { bytes: utf8("no object") });
    await write(store, ...varied.slice(3));
    const snapshot = await store.snapshot();
    const collection = heldObjectsOf(card).rowsOf(card).boundTo(new CollectionQueryable(store).collectionOf(snapshot));
    const queryable = new TableQueryable(store);

    expect(linksOf(await queryable.rowsOf(snapshot, cards, [])).toSorted()).toEqual(linksOf(varied).toSorted());
    const orders = [[], ["at"], ["rank", "at"], ["to", "rank"], ["isOpen", "rank"], ["rank"]] as const;
    for (const by of orders) {
      const ordered = collection.orderedBy(...by);
      expect(linksOf(await queryable.rowsOf(snapshot, cards, by))).toEqual(linksOf(await ordered.rowsFrom(0, 10)));
      expect(linksOf(await queryable.rowsOf(snapshot, cards, by, new Stretch(2, 3)))).toEqual(
        linksOf(await ordered.rowsFrom(2, 3)),
      );
    }
  });

  it("are each written to the bytes of the blob it came of", async () => {
    const store = newStore();
    await write(store, ...varied);
    const rows = await new TableQueryable(store).rowsOf(await store.snapshot(), cards, ["at"]);
    expect(rows).toHaveLength(varied.length);
    for (const row of rows) expect(row.bytes).toEqual(await store.get(row.link));
  });

  it("hold a schema that is an object of its own as the blob it is, beside one written to it with the same fields", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const schemas = tableOf(rootSchema);
    await store.commit({ roots: [rootSchema.link], blobs: [rootSchema.bytes] });
    const alone = await store.snapshot();
    const written = encodeSchema(rootSchema.document);
    await store.commit({ roots: [written.link], blobs: [written.bytes] });

    for (const [snapshot, links] of [
      [alone, [rootSchema.link]],
      [await store.snapshot(), [rootSchema.link, written.link]],
    ] as const) {
      const rows = await queryable.rowsOf(snapshot, schemas, []);
      expect(linksOf(rows).toSorted()).toEqual(links.toSorted());
      for (const row of rows) expect(row.bytes).toEqual(await snapshot.get(row.link));
    }
  });

  it("are refused where the file holds under a field another value than the blob does", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await write(store, cardOf({ at: 5 }));
    const snapshot = await store.snapshot();
    await queryable.rowsOf(snapshot, cards, []);
    runOn(store.connection, sql`UPDATE tables.${quoted(cards.definition.link)} SET "at" = ${encodeValue(6)}`);
    await expect(queryable.rowsOf(snapshot, cards, [])).rejects.toThrow("is another blob");
  });

  it("are none in a stretch that counts none", async () => {
    const store = newStore();
    await write(store, ...varied);
    expect(await new TableQueryable(store).rowsOf(await store.snapshot(), cards, ["at"], new Stretch(1, 0))).toEqual(
      [],
    );
  });

  it("go by a string in the order of the bytes it is written to, the shorter first", async () => {
    const store = newStore();
    const names = ["alice", "Bob", "Al", "Zoë", "Bobby", "Alice"];
    await write(store, ...names.map((name) => cardOf({ name })));
    const rows = await new TableQueryable(store).rowsOf(await store.snapshot(), cards, ["name"]);
    expect(rows.map(({ data }) => data.name)).toEqual(["Al", "Bob", "Zoë", "Alice", "Bobby", "alice"]);
  });

  it("are those of the snapshot read, also once the table holds what was written after it", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const [first, second, third] = varied as [Card, Card, Card];
    await write(store, first);
    const early = await store.snapshot();
    await write(store, second);
    const middle = await store.snapshot();
    await write(store, third);
    const late = await store.snapshot();

    expect(linksOf(await queryable.rowsOf(middle, cards, ["at"]))).toEqual(linksOf([second, first]));
    expect(linksOf(await queryable.rowsOf(late, cards, ["at", "isOpen"]))).toEqual(linksOf([second, third, first]));
    expect(linksOf(await queryable.rowsOf(early, cards, ["at"]))).toEqual(linksOf([first]));
    expect(linksOf(await queryable.rowsOf(middle, cards, ["at"]))).toEqual(linksOf([second, first]));
  });

  it("are counted as far as the snapshot read", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await write(store, ...varied.slice(0, 2), encodeObject(other, { at: 1 }));
    const early = await store.snapshot();
    await write(store, ...varied.slice(2));

    expect(await queryable.rowCountOf(await store.snapshot(), cards)).toBe(varied.length);
    expect(await queryable.rowCountOf(early, cards)).toBe(2);
  });

  it("are refused on a snapshot of another store", async () => {
    const snapshot = await newStore().snapshot();
    await expect(new TableQueryable(newStore()).rowsOf(snapshot, cards, [])).rejects.toThrow(
      "the snapshot is of another store",
    );
  });
});

describe("a table", () => {
  it("is made as it is first read, and not as it is declared or as an object of its schema is written", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await write(store, ...varied, encodeObject(other, { at: 1 }));
    tableOf(other);
    expect(tablesKeptOn(store)).toEqual([]);
    await queryable.rowsOf(await store.snapshot(), cards, []);
    expect(tablesKeptOn(store)).toEqual([cards.definition.link]);
  });

  it("is read before any blob is written, and holds no row", async () => {
    const store = newStore();
    expect(await new TableQueryable(store).rowsOf(await store.snapshot(), cards, ["at"])).toEqual([]);
  });

  it("is one with another declared of the same schema", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await write(store, ...varied);
    const snapshot = await store.snapshot();
    const rows = await queryable.rowsOf(snapshot, cards, ["at"]);
    expect(await queryable.rowsOf(snapshot, tableOf(card), ["at"])).toEqual(rows);
    expect(tablesKeptOn(store)).toEqual([cards.definition.link]);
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

    const early = await store.snapshotAt(await write(store, first));
    const blobCount = await write(store, second);
    const middle = await store.snapshotAt(blobCount);
    expect(await countReadBy(() => queryable.rowsOf(middle, cards, []))).toBe(blobCount);
    expect(await countReadBy(() => queryable.rowsOf(middle, cards, ["at"]))).toBe(0);
    expect(await countReadBy(() => queryable.rowsOf(early, cards, []))).toBe(0);

    const late = await store.snapshotAt(await write(store, third));
    expect(await countReadBy(() => queryable.rowsOf(late, cards, []))).toBe(late.blobCount - blobCount);
    expect(await countReadBy(() => queryable.rowsOf(late, tableOf(other), []))).toBe(late.blobCount);
  });
});
