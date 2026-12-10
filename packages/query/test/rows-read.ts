import {
  decodeSchema,
  type EncodedObject,
  encodeObject,
  encodeSchema,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  rootSchema,
  setOf,
  type ValueMap,
} from "@estoc/object";
import { any, array, boolean, bytes, type DataOf, integer, link, optional, schema, set, string } from "@estoc/schema";
import { BlobsBackend, recordSchema, type Snapshot, type SqliteStore, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  descending,
  entrySchema,
  heldBlobs,
  leftJoinedEntrySchema,
  type OrderingField,
  orderedRowSchema,
  type Queryable,
  type Rows,
  rowsInIndexOrder,
  rowsInOrderOf,
} from "../src/index.ts";

const utf8 = (text: string) => new TextEncoder().encode(text);
const [here, there] = [utf8("here"), utf8("there")];
const [toHere, toThere] = [new LinkValue(linkOf(here)), new LinkValue(linkOf(there))];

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
const cards = heldBlobs.rowsOf(card);

type Card = EncodedObject<DataOf<typeof card>>;

const cardOf = (data: Partial<DataOf<typeof card>>): Card =>
  encodeObject(card, { at: 0, to: toHere, isOpen: false, name: "", tags: setOf<string>([]), lines: [], ...data });

const variedCards: readonly Card[] = [
  cardOf({ at: 300, rank: 2, to: toThere }),
  cardOf({ at: 5, rank: 2 }),
  cardOf({ at: 5, isOpen: true }),
  cardOf({ at: 70_000, rank: 0, name: "Zoë", seal: Uint8Array.of(0, 255), tags: setOf(["b", "a"]), lines: [3, 1, 3] }),
  cardOf({ at: 2 ** 40, rank: 24, extra: { nested: [{ deep: toThere }, "text", 7] } }),
  cardOf({ at: 23, rank: 2, extra: false }),
];

const parcel = schema("Parcel", { at: integer(), to: link(), weight: optional(integer()), note: string() });
const parcels = heldBlobs.rowsOf(parcel);
const other = schema("Other", { at: integer() });

type Parcel = EncodedObject<DataOf<typeof parcel>>;

const parcelOf = (data: Partial<DataOf<typeof parcel>>): Parcel =>
  encodeObject(parcel, { at: 0, to: toHere, note: "", ...data });

const variedParcels: readonly Parcel[] = [
  parcelOf({ at: 300, weight: 2, to: toThere }),
  parcelOf({ at: 5, weight: 2, note: "fragile" }),
  parcelOf({ at: 7 }),
  parcelOf({ at: 70_000, weight: 0, to: toThere, note: "Zoë" }),
  parcelOf({ at: 23, weight: 24 }),
];

const recordedParcels = heldBlobs.rowsOf(recordSchema).linksAt("object").rowsOf(parcel);

const takenParcel = schema("Taken Parcel", { to: link(), parcel: link() });
const takenParcels = recordedParcels.rowsTaking(takenParcel).field("to", "to").link("parcel").rows();

const destination = schema("Destination", { to: link() });
const destinations = parcels.rowsTaking(destination).field("to", "to").rows();

const receipt = schema("Receipt", { parcel: link<Parcel>(), at: integer() });
const parcelOfReceipt = schema("Parcel Of Receipt", { parcel: link<Parcel>() });

const receipts = heldBlobs.rowsOf(receipt);

const receiptOf = ({ link }: { readonly link: Link<unknown> }, at: number) =>
  encodeObject(receipt, { parcel: new LinkValue(link as Link<Parcel>), at });

const entryOf = (left: EncodedObject, right: { readonly link: Link<unknown> }) =>
  encodeObject(entrySchema, { left: new LinkValue(left.link), right: new LinkValue(right.link) });

const leftJoinedEntryOf = (left: EncodedObject, right?: { readonly link: Link<unknown> }) =>
  encodeObject(
    leftJoinedEntrySchema,
    right === undefined
      ? { left: new LinkValue(left.link) }
      : { left: new LinkValue(left.link), right: new LinkValue(right.link) },
  );

const moment = schema("Moment", { at: integer() });

const orderedRowOf = (index: number, { link }: EncodedObject) =>
  encodeObject(orderedRowSchema, { index, row: new LinkValue(link) });

const newStore = (): SqliteStore => new Store(new BlobsBackend(memoryDatabase()));

const blobsWith = (written: readonly { readonly bytes: Uint8Array }[]) => [
  ...written.map(({ bytes }) => bytes),
  here,
  there,
  ...card.blobs,
  ...parcel.blobs,
  ...other.blobs,
  ...receipt.blobs,
];

const hold = (store: Store, ...written: readonly { readonly bytes: Uint8Array }[]) =>
  store.commit({ roots: written.map(({ bytes }) => linkOf(bytes)), blobs: blobsWith(written) });

const record = (store: Store, ...written: readonly EncodedObject[]) =>
  store.commit({ statements: written.map(({ link }) => link), blobs: blobsWith(written) });

const linksOf = (rows: readonly EncodedObject[]) => rows.map(({ link }) => link);

// why: the order rows are read in is no part of what a queryable gives, so what is read is put in one here.
const sortedLinksOf = (rows: readonly EncodedObject[]) => linksOf(rows).toSorted();

const rowsInOrder = <F extends ValueMap, N extends keyof F & string>(
  queryable: Queryable,
  snapshot: Snapshot,
  rows: Rows<F>,
  ...by: readonly (N | OrderingField<N>)[]
) => rowsInOrderOf(queryable, snapshot, rows.orderedBy(...by));

type Rank = number | string | boolean | undefined;

function comparedRanks(one: Rank, other: Rank): number {
  if (one === other) return 0;
  if (one === undefined || other === undefined) return one === undefined ? -1 : 1;
  // why: `<` puts strings in the order of their UTF-16 code units, where one outside the BMP comes before U+FFFF.
  if (typeof one === "string" && typeof other === "string") return Buffer.compare(utf8(one), utf8(other));
  return one < other ? -1 : 1;
}

function inOrder<T extends EncodedObject>(rows: readonly T[], ...ranksOf: readonly ((row: T) => Rank)[]): T[] {
  const compared = (one: T, other: T) =>
    ranksOf.map((rankOf) => comparedRanks(rankOf(one), rankOf(other))).find((difference) => difference !== 0) ?? 0;
  const sorted = rows.toSorted(compared);
  for (const [at, row] of sorted.entries()) {
    const next = sorted[at + 1];
    if (next !== undefined && compared(row, next) === 0) throw new Error("two rows are equal in every rank");
  }
  return sorted;
}

const rankUnder =
  <F extends ValueMap>(field: keyof F & string) =>
  ({ data }: EncodedObject<F>): Rank => {
    const value = data[field];
    return value instanceof LinkValue ? value.link : (value as Rank);
  };

export function describeRowsReadOf(queryableOn: (store: SqliteStore) => Queryable): void {
  async function recordedStore() {
    const store = newStore();
    await record(store, ...variedParcels, encodeObject(other, { at: 1 }));
    await hold(store, parcelOf({ at: 1 }));
    return { snapshot: await store.snapshot(), queryable: queryableOn(store) };
  }

  describe("the objects of a schema among the blobs held", () => {
    it("are those that name the schema and fit it", async () => {
      const store = newStore();
      const misfit = { bytes: objectFormat.encode(new ObjectValue(card.link, { at: "soon" })) };
      await hold(store, ...variedCards.slice(0, 3), encodeObject(other, { at: 1 }), misfit, { bytes: utf8("none") });
      await hold(store, ...variedCards.slice(3));
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);

      expect(linksOf(await queryable.rowsOf(snapshot, cards)).toSorted()).toEqual(linksOf(variedCards).toSorted());
      expect(await queryable.rowCountOf(snapshot, cards)).toBe(variedCards.length);
    });

    it("go by counts, links, booleans and absent values, the absent first", async () => {
      const store = newStore();
      await hold(store, ...variedCards);
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);

      const orders = [
        ["at", "isOpen"],
        ["rank", "at", "isOpen"],
        ["to", "rank", "at"],
        ["isOpen", "rank", "at"],
      ] as const;
      for (const by of orders) {
        const ordered = linksOf(inOrder(variedCards, ...by.map((field) => rankUnder<Card["data"]>(field))));
        expect(linksOf(await rowsInOrder(queryable, snapshot, cards, ...by))).toEqual(ordered);
        const third = cards.orderedBy(...by).rowsWithin("index", 2, 5);
        expect(linksOf(await rowsInOrderOf(queryable, snapshot, third))).toEqual(ordered.slice(2, 5));
      }
    });

    it("go the other way by a field that is descending, those that hold nothing under it last, and by the others as they do otherwise", async () => {
      const store = newStore();
      const [absent, low, high, alsoHigh] = [
        cardOf({ at: 4 }),
        cardOf({ at: 3, rank: 1 }),
        cardOf({ at: 1, rank: 2 }),
        cardOf({ at: 5, rank: 2 }),
      ];
      await hold(store, low, alsoHigh, absent, high);
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);

      expect(linksOf(await rowsInOrder(queryable, snapshot, cards, descending("rank")))).toEqual(
        linksOf([high, alsoHigh, low, absent]),
      );
      expect(linksOf(await rowsInOrder(queryable, snapshot, cards, descending("rank"), descending("at")))).toEqual(
        linksOf([alsoHigh, high, low, absent]),
      );
      expect(linksOf(await rowsInOrder(queryable, snapshot, cards, "rank", descending("at")))).toEqual(
        linksOf([absent, low, alsoHigh, high]),
      );
      const greatest = cards.orderedBy(descending("rank"), descending("at")).rowsWithin("index", 0, 1);
      expect(linksOf(await rowsInOrderOf(queryable, snapshot, greatest))).toEqual([alsoHigh.link]);
    });

    it("go by a string in the order of its code points, a longer one before a shorter where it has the lesser", async () => {
      const store = newStore();
      const names = ["alice", "\u{1F600}", "Bob", "Al", "Zoë", "\uFFFF", "Bobby", "", "Alice"];
      await hold(store, ...names.map((name) => cardOf({ name })));
      const rows = await rowsInOrder(queryableOn(store), await store.snapshot(), cards, "name");
      expect(rows.map(({ data }) => data.name)).toEqual([
        "",
        "Al",
        "Alice",
        "Bob",
        "Bobby",
        "Zoë",
        "alice",
        "\uFFFF",
        "\u{1F600}",
      ]);
    });

    it("go by an integer in the order of the numbers, those below zero first", async () => {
      const store = newStore();
      const [least, greatest] = [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];
      await hold(store, ...[-24, greatest, 24, -1, least, 0, greatest - 1, -2, 1].map((at) => cardOf({ at })));
      const rows = await rowsInOrder(queryableOn(store), await store.snapshot(), cards, "at");
      expect(rows.map(({ data }) => data.at)).toEqual([least, -24, -2, -1, 0, 1, 24, greatest - 1, greatest]);
    });

    it("go under a field that holds a value of any type by integers, then strings, then the rest in the order of the bytes each is written to", async () => {
      const tagged = schema("Tagged", { tag: optional(any()) });
      const tags = [true, "b", 3, [1], toHere, "", Uint8Array.of(1), -1, { a: 1 }, "10", false, toHere.link];
      const written = [encodeObject(tagged, {}), ...tags.map((tag) => encodeObject(tagged, { tag }))];
      const store = newStore();
      await store.commit({ roots: linksOf(written), blobs: [...blobsWith(written), ...tagged.blobs] });

      const rows = await rowsInOrder(queryableOn(store), await store.snapshot(), heldBlobs.rowsOf(tagged), "tag");
      expect(rows.map(({ data }) => data.tag)).toEqual([
        undefined,
        -1,
        3,
        "",
        "10",
        "b",
        toHere.link,
        Uint8Array.of(1),
        [1],
        { a: 1 },
        toHere,
        false,
        true,
      ]);
    });

    it("go by the other fields in the order their names are written to the schema, where they are equal in those asked for", async () => {
      const crate = schema("Crate", { weight: integer(), tier: integer(), aisle: string(), from: link() });
      const load = schema("Load", { weight: integer(), tier: integer(), aisle: string() });
      const crates = heldBlobs.rowsOf(crate);
      const loads = crates.rowsTaking(load).field("aisle", "aisle").field("weight", "weight").field("tier", "tier");
      const loadAtIndex = schema("Load At Index", {
        index: integer(),
        weight: integer(),
        tier: integer(),
        aisle: string(),
      });
      const loadsInOrder = (by: readonly "weight"[]) =>
        loads
          .rows()
          .orderedBy(...by)
          .rowsTaking(loadAtIndex)
          .field("index", "index")
          .fieldAt("weight", "row", "weight")
          .fieldAt("tier", "row", "tier")
          .fieldAt("aisle", "row", "aisle")
          .rows();
      const written = [
        { weight: 2, tier: 9, aisle: "" },
        { weight: 2, tier: 4, aisle: "b" },
        { weight: 2, tier: 4, aisle: "a" },
        { weight: 1, tier: 8, aisle: "" },
      ].map((data) => encodeObject(crate, { ...data, from: toHere }));
      const store = newStore();
      await store.commit({ roots: linksOf(written), blobs: [...blobsWith(written), ...crate.blobs] });
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);

      const read = async (by: readonly "weight"[]) =>
        [
          await rowsInOrder(queryable, snapshot, crates, ...by),
          rowsInIndexOrder(await queryable.rowsOf(snapshot, loadsInOrder(by))),
        ].map((rows) => rows.map(({ data }) => [data.weight, data.tier, data.aisle]));
      const byWeight = [
        [1, 8, ""],
        [2, 4, "a"],
        [2, 4, "b"],
        [2, 9, ""],
      ];
      const byTier = [
        [2, 4, "a"],
        [2, 4, "b"],
        [1, 8, ""],
        [2, 9, ""],
      ];
      expect(await read(["weight"])).toEqual([byWeight, byWeight]);
      expect(await read([])).toEqual([byTier, byTier]);
    });

    it("hold a string with U+0000 in it as it was written, and go by it and are found by it", async () => {
      const store = newStore();
      const names = ["a\u0000b", "a", "a\u0000", "\u0000"];
      await hold(store, ...names.map((name) => cardOf({ name })));
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);

      const rows = await rowsInOrder(queryable, snapshot, cards, "name");
      expect(rows.map(({ data }) => data.name)).toEqual(["\u0000", "a", "a\u0000", "a\u0000b"]);
      for (const row of rows) expect(row.bytes).toEqual(await store.get(row.link));
      const found = await queryable.rowsOf(snapshot, cards.rowsWhere("name", "a\u0000"));
      expect(found.map(({ data }) => data.name)).toEqual(["a\u0000"]);
    });

    it("hold a string that starts with U+FEFF as it was written, apart from the one without it", async () => {
      const store = newStore();
      const names = ["draft", "\uFEFFdraft", "\uFEFF"];
      await hold(store, ...names.map((name) => cardOf({ name })));
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);

      const rows = await rowsInOrder(queryable, snapshot, cards, "name");
      expect(rows.map(({ data }) => data.name)).toEqual(["draft", "\uFEFF", "\uFEFFdraft"]);
      for (const row of rows) expect(row.bytes).toEqual(await store.get(row.link));

      const labels = cards
        .rowsTaking(schema("Label", { name: string() }))
        .field("name", "name")
        .rows();
      const taken = await queryable.rowsOf(snapshot, labels);
      expect(taken.map(({ data }) => data.name).toSorted()).toEqual(names.toSorted());
      expect(new Set(linksOf(taken)).size).toBe(names.length);
      expect(await queryable.rowCountOf(snapshot, labels)).toBe(names.length);
    });

    it("are each written to the bytes of the blob it came of", async () => {
      const store = newStore();
      await hold(store, ...variedCards);
      const rows = await queryableOn(store).rowsOf(await store.snapshot(), cards);
      expect(rows).toHaveLength(variedCards.length);
      for (const row of rows) expect(row.bytes).toEqual(await store.get(row.link));
    });

    it("hold a schema that is an object of its own as the blob it is, beside one written to it with the same fields", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const schemas = heldBlobs.rowsOf(rootSchema);
      await store.commit({ roots: [rootSchema.link], blobs: [rootSchema.bytes] });
      const alone = await store.snapshot();
      const written = encodeSchema(rootSchema.document);
      await store.commit({ roots: [written.link], blobs: [written.bytes] });

      for (const [snapshot, links] of [
        [alone, [rootSchema.link]],
        [await store.snapshot(), [rootSchema.link, written.link]],
      ] as const) {
        const rows = await queryable.rowsOf(snapshot, schemas);
        expect(sortedLinksOf(rows)).toEqual(links.toSorted());
        for (const row of rows) expect(row.bytes).toEqual(await snapshot.get(row.link));
        // why: the two hold the same under every field, so their links alone tell which index each is at.
        for (const ordered of [schemas.orderedBy(), schemas.orderedBy(descending("title"))])
          for (const [index, link] of links.toSorted().entries()) {
            const one = ordered.rowsWithin("index", index, index + 1);
            expect(linksOf(await rowsInOrderOf(queryable, snapshot, one))).toEqual([link]);
          }
      }
    });

    it("are none before any blob is written", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      expect(await queryable.rowsOf(await store.snapshot(), cards)).toEqual([]);
      expect(await queryable.rowCountOf(await store.snapshot(), cards)).toBe(0);
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const [first, second, third] = variedCards as [Card, Card, Card];
      await hold(store, first);
      const early = await store.snapshot();
      await hold(store, second);
      const middle = await store.snapshot();
      await hold(store, third);
      const late = await store.snapshot();

      expect(linksOf(await rowsInOrder(queryable, middle, cards, "at"))).toEqual(linksOf([second, first]));
      expect(linksOf(await rowsInOrder(queryable, late, cards, "at", "isOpen"))).toEqual(
        linksOf([second, third, first]),
      );
      expect(linksOf(await rowsInOrder(queryable, early, cards, "at"))).toEqual(linksOf([first]));
      expect(linksOf(await rowsInOrder(queryable, middle, cards, "at"))).toEqual(linksOf([second, first]));
    });

    it("are counted as far as the snapshot read", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      await hold(store, ...variedCards.slice(0, 2), encodeObject(other, { at: 1 }));
      const early = await store.snapshot();
      await hold(store, ...variedCards.slice(2));

      expect(await queryable.rowCountOf(await store.snapshot(), cards)).toBe(variedCards.length);
      expect(await queryable.rowCountOf(early, cards)).toBe(2);
    });

    it("are refused on a snapshot of another store", async () => {
      const snapshot = await newStore().snapshot();
      const queryable = queryableOn(newStore());
      const refusal = "the snapshot is of another store";
      await expect(queryable.rowsOf(snapshot, cards)).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, cards)).rejects.toThrow(refusal);
      await expect(queryable.rowsOf(snapshot, takenParcels)).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, takenParcels)).rejects.toThrow(refusal);
    });

    it("go by the fields of a schema that was read of its bytes, which the types name none of", async () => {
      const store = newStore();
      await hold(store, ...variedCards);
      const cardsOfSchemaRead = heldBlobs.rowsOf(decodeSchema(card.bytes));

      const rows = await rowsInOrder(queryableOn(store), await store.snapshot(), cardsOfSchemaRead, "at", "isOpen");
      expect(linksOf(rows)).toEqual(linksOf(inOrder(variedCards, rankUnder("at"), rankUnder("isOpen"))));
    });
  });

  describe("the objects of a schema that rows link to", () => {
    it("are those a Record links to, and no others that name the schema", async () => {
      const store = newStore();
      await record(store, ...variedParcels.slice(0, 3), encodeObject(other, { at: 1 }));
      await hold(store, parcelOf({ at: 1 }));
      await record(store, ...variedParcels.slice(3));
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);

      const orders = [["at"], ["weight", "at"], ["to", "at"]] as const;
      for (const by of orders) {
        const ordered = linksOf(inOrder(variedParcels, ...by.map((field) => rankUnder<Parcel["data"]>(field))));
        expect(linksOf(await rowsInOrder(queryable, snapshot, recordedParcels, ...by))).toEqual(ordered);
        const second = recordedParcels.orderedBy(...by).rowsWithin("index", 1, 4);
        expect(linksOf(await rowsInOrderOf(queryable, snapshot, second))).toEqual(ordered.slice(1, 4));
      }
      expect(await queryable.rowCountOf(snapshot, recordedParcels)).toBe(variedParcels.length);
    });

    it("are each written to the bytes of the blob it came of", async () => {
      const { snapshot, queryable } = await recordedStore();
      const rows = await rowsInOrder(queryable, snapshot, recordedParcels, "at");
      expect(rows.map(({ bytes }) => bytes)).toEqual(
        variedParcels.toSorted((one, other) => one.data.at - other.data.at).map(({ bytes }) => bytes),
      );
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const [first, second] = variedParcels as [Parcel, Parcel];
      await record(store, first);
      await hold(store, second);
      const early = await store.snapshot();
      await record(store, second);
      const late = await store.snapshot();

      expect(linksOf(await rowsInOrder(queryable, late, recordedParcels, "at"))).toEqual(linksOf([second, first]));
      expect(await queryable.rowCountOf(late, recordedParcels)).toBe(2);
      expect(linksOf(await rowsInOrder(queryable, early, recordedParcels, "at"))).toEqual(linksOf([first]));
      expect(await queryable.rowCountOf(early, recordedParcels)).toBe(1);
    });

    it("are found as well by the links that rows taken of others hold", async () => {
      const { snapshot, queryable } = await recordedStore();
      const parcelsTaken = takenParcels.linksAt("parcel").rowsOf(parcel);
      expect(linksOf(await rowsInOrder(queryable, snapshot, parcelsTaken, "at"))).toEqual(
        linksOf(inOrder(variedParcels, ({ data }) => data.at)),
      );
    });

    it("are none of a schema that no object linked to names", async () => {
      const { snapshot, queryable } = await recordedStore();
      const strangers = takenParcels.linksAt("to").rowsOf(parcel);
      expect(await queryable.rowsOf(snapshot, strangers)).toEqual([]);
      expect(await queryable.rowCountOf(snapshot, strangers)).toBe(0);
    });
  });

  describe("rows taken of others", () => {
    it("are the objects of their schema that hold fields of the objects read and the link of each", async () => {
      const { snapshot, queryable } = await recordedStore();
      const taken = variedParcels.map(({ data, link }) =>
        encodeObject(takenParcel, { to: data.to, parcel: new LinkValue(link) }),
      );

      const rows = await queryable.rowsOf(snapshot, takenParcels);
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(taken));
      expect(rows.map(({ data }) => data.parcel.link).toSorted()).toEqual(linksOf(variedParcels).toSorted());
      expect(await queryable.rowCountOf(snapshot, takenParcels)).toBe(variedParcels.length);
    });

    it("hold a row once however many rows give it", async () => {
      const { snapshot, queryable } = await recordedStore();
      const rows = await queryable.rowsOf(snapshot, destinations);
      expect(rows.map(({ data }) => data.to.link).toSorted()).toEqual([toHere.link, toThere.link].toSorted());
      expect(await queryable.rowCountOf(snapshot, destinations)).toBe(2);
    });

    it("are taken of rows that were taken themselves", async () => {
      const { snapshot, queryable } = await recordedStore();
      const reached = takenParcels.rowsTaking(destination).field("to", "to").rows();
      const rows = await queryable.rowsOf(snapshot, reached);
      expect(rows.map(({ data }) => data.to.link).toSorted()).toEqual([toHere.link, toThere.link].toSorted());
    });

    it("hold under a field the link of the object read, or a link that the object holds", async () => {
      const store = newStore();
      const [sent, kept] = [parcelOf({ at: 1 }), parcelOf({ at: 2 })];
      const written = [sent, kept, encodeObject(receipt, { parcel: new LinkValue(sent.link), at: 3 })];
      await store.commit({ roots: linksOf(written), blobs: [...blobsWith(written), ...receipt.blobs] });
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);

      const parcelsRead = parcels.rowsTaking(parcelOfReceipt).link("parcel").rows();
      const parcelsOfReceipts = heldBlobs.rowsOf(receipt).rowsTaking(parcelOfReceipt).field("parcel", "parcel").rows();
      const linked = (rows: typeof parcelsRead) =>
        rowsInOrder(queryable, snapshot, rows.linksAt("parcel").rowsOf(parcel), "at");
      expect(linksOf(await linked(parcelsRead))).toEqual(linksOf([sent, kept]));
      expect(linksOf(await linked(parcelsOfReceipts))).toEqual(linksOf([sent]));
    });

    it("leave out a field where the row each is taken of left it out, of the rows read and of what they link to", async () => {
      const store = newStore();
      const sent = variedParcels.map((written, at) => receiptOf(written, at));
      await hold(store, ...variedParcels, ...sent);
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);
      const weighed = schema("Weighed", { at: integer(), weight: optional(integer()) });
      const weights = variedParcels.map(({ data: { at, weight } }) =>
        encodeObject(weighed, weight === undefined ? { at } : { at, weight }),
      );

      const ofParcels = parcels.rowsTaking(weighed).field("at", "at").field("weight", "weight").rows();
      const ofReceipts = receipts
        .rowsJoinedAt("parcel", parcels)
        .rowsTaking(weighed)
        .fieldAt("at", "right", "at")
        .fieldAt("weight", "right", "weight")
        .rows();
      for (const taken of [ofParcels, ofReceipts]) {
        const rows = await queryable.rowsOf(snapshot, taken);
        expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(weights));
        expect(rows.filter(({ data }) => !("weight" in data)).map(({ data }) => data.at)).toEqual([7]);
      }
    });

    it("take a field that is named by a number as one named by its digits", async () => {
      const positions = schema("Positions", { at: integer(), 0: integer() });
      const store = newStore();
      await record(store, parcelOf({ at: 4 }));
      const taken = parcels.rowsTaking(positions).field("at", "at").field("0", "at").rows();
      const rows = await queryableOn(store).rowsOf(await store.snapshot(), taken);
      expect(rows.map(({ data }) => data)).toEqual([{ at: 4, "0": 4 }]);
    });

    it("hold each field apart where two are named alike but for the case of letters outside ASCII", async () => {
      const accented = schema("Accented", { é: integer(), É: integer() });
      const store = newStore();
      const written = encodeObject(accented, { é: 1, É: 2 });
      await store.commit({ roots: [written.link], blobs: [written.bytes, ...accented.blobs] });
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);
      const held = heldBlobs.rowsOf(accented);
      const swapped = held.rowsTaking(accented).field("é", "É").field("É", "é").rows();

      expect(linksOf(await rowsInOrder(queryable, snapshot, held, "É"))).toEqual([written.link]);
      expect(await queryable.rowCountOf(snapshot, held.rowsWhere("É", 2))).toBe(1);
      expect(await queryable.rowCountOf(snapshot, held.rowsWhere("É", 1))).toBe(0);
      expect((await queryable.rowsOf(snapshot, swapped)).map(({ data }) => data)).toEqual([{ é: 2, É: 1 }]);
    });
  });

  describe("rows where a field holds a value", () => {
    it("are those of the rows compared that hold it", async () => {
      const { snapshot, queryable } = await recordedStore();
      const linksIn = async (rows: typeof recordedParcels) =>
        linksOf(await rowsInOrder(queryable, snapshot, rows, "at"));
      const linksAmong = (isHeld: (data: Parcel["data"]) => boolean) =>
        linksOf(
          inOrder(
            variedParcels.filter(({ data }) => isHeld(data)),
            ({ data }) => data.at,
          ),
        );

      expect(await linksIn(recordedParcels.rowsWhere("to", toThere))).toEqual(
        linksAmong(({ to }) => to.link === toThere.link),
      );
      expect(await linksIn(recordedParcels.rowsWhere("note", "Zoë"))).toEqual(linksAmong(({ note }) => note === "Zoë"));
      expect(await linksIn(recordedParcels.rowsWhere("weight", 2))).toEqual(linksAmong(({ weight }) => weight === 2));
      expect(await linksIn(recordedParcels.rowsWhere("to", toThere))).toHaveLength(2);
      expect(await linksIn(recordedParcels.rowsWhere("at", 24))).toEqual([]);
      expect(await queryable.rowCountOf(snapshot, recordedParcels.rowsWhere("weight", 2))).toBe(2);
    });

    it("are objects where the rows compared are, so the link of each is taken", async () => {
      const { snapshot, queryable } = await recordedStore();
      const takenThere = recordedParcels
        .rowsWhere("to", toThere)
        .rowsTaking(takenParcel)
        .field("to", "to")
        .link("parcel")
        .rows();
      const rows = await queryable.rowsOf(snapshot, takenThere);
      expect(rows.map(({ data }) => data.parcel.link).toSorted()).toEqual(
        linksOf(variedParcels.filter(({ data }) => data.to.link === toThere.link)).toSorted(),
      );
    });

    it("are those of rows taken of others that hold it", async () => {
      const { snapshot, queryable } = await recordedStore();
      const rows = await queryable.rowsOf(snapshot, destinations.rowsWhere("to", toThere));
      expect(rows.map(({ data }) => data.to.link)).toEqual([toThere.link]);
    });

    it("are those that hold the greatest or the least integer that an object holds", async () => {
      const store = newStore();
      const [greatest, least] = [parcelOf({ at: Number.MAX_SAFE_INTEGER }), parcelOf({ at: Number.MIN_SAFE_INTEGER })];
      await hold(store, greatest, least, parcelOf({ at: Number.MAX_SAFE_INTEGER - 1 }));
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);
      const linksWhereAt = async (at: number) => linksOf(await queryable.rowsOf(snapshot, parcels.rowsWhere("at", at)));

      expect(await linksWhereAt(Number.MAX_SAFE_INTEGER)).toEqual([greatest.link]);
      expect(await linksWhereAt(Number.MIN_SAFE_INTEGER)).toEqual([least.link]);
    });

    it("are those that hold it as it is written, under a field that holds a value of any type", async () => {
      const tagged = schema("Tagged", { tag: any() });
      const [counted, named] = [encodeObject(tagged, { tag: 1 }), encodeObject(tagged, { tag: "1" })];
      const store = newStore();
      await store.commit({ roots: linksOf([counted, named]), blobs: [counted.bytes, named.bytes, ...tagged.blobs] });
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);
      const held = heldBlobs.rowsOf(tagged);

      expect(linksOf(await queryable.rowsOf(snapshot, held.rowsWhere("tag", 1)))).toEqual([counted.link]);
      expect(linksOf(await queryable.rowsOf(snapshot, held.rowsWhere("tag", "1")))).toEqual([named.link]);
    });
  });

  describe("a union of rows", () => {
    const stop = schema("Stop", { at: integer(), to: link() });
    const stopsOfParcels = parcels.rowsTaking(stop).field("at", "at").field("to", "to").rows();
    const stopsOfCards = cards.rowsTaking(stop).field("to", "to").field("at", "at").rows();

    it("holds each object of those put together once", async () => {
      const { snapshot, queryable } = await recordedStore();
      const [light, sentThere] = [recordedParcels.rowsWhere("weight", 2), recordedParcels.rowsWhere("to", toThere)];
      const united = variedParcels.filter(({ data }) => data.weight === 2 || data.to.link === toThere.link);

      const rows = await rowsInOrder(queryable, snapshot, light.union(sentThere), "at");
      expect(linksOf(rows)).toEqual(linksOf(inOrder(united, ({ data }) => data.at)));
      expect(rows).toHaveLength(3);
      expect(await queryable.rowCountOf(snapshot, light.union(sentThere))).toBe(3);
      expect(await queryable.rowCountOf(snapshot, light.union(light, recordedParcels))).toBe(variedParcels.length);
    });

    it("holds once a row that is taken of objects of two schemas, whatever order its fields were told in", async () => {
      const store = newStore();
      await hold(store, parcelOf({ at: 5 }), parcelOf({ at: 7, to: toThere }), cardOf({ at: 5 }), cardOf({ at: 9 }));
      const snapshot = await store.snapshot();
      const queryable = queryableOn(store);
      const stops = stopsOfParcels.union(stopsOfCards);

      const united = [
        { at: 5, to: toHere },
        { at: 7, to: toThere },
        { at: 9, to: toHere },
      ];
      const rows = await queryable.rowsOf(snapshot, stops);
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(united.map((data) => encodeObject(stop, data))));
      expect(await queryable.rowCountOf(snapshot, stops)).toBe(3);
    });

    it("is read as other rows are: compared, taken of, and linked from", async () => {
      const { snapshot, queryable } = await recordedStore();
      const [light, sentThere] = [recordedParcels.rowsWhere("weight", 2), recordedParcels.rowsWhere("to", toThere)];
      const united = light.union(sentThere);
      const lightThere = variedParcels.filter(({ data }) => data.weight === 2 && data.to.link === toThere.link);

      expect(linksOf(await queryable.rowsOf(snapshot, united.rowsWhere("at", 300)))).toEqual(linksOf(lightThere));
      const reached = united.rowsTaking(destination).field("to", "to").rows();
      expect((await queryable.rowsOf(snapshot, reached)).map(({ data }) => data.to.link).toSorted()).toEqual(
        [toHere.link, toThere.link].toSorted(),
      );
      const takenOfEach = takenParcels.rowsWhere("to", toHere).union(takenParcels.rowsWhere("to", toThere));
      const linked = await rowsInOrder(queryable, snapshot, takenOfEach.linksAt("parcel").rowsOf(parcel), "at");
      expect(linksOf(linked)).toEqual(linksOf(inOrder(variedParcels, ({ data }) => data.at)));
    });

    it("holds the root schema and an object written to it with the same fields apart", async () => {
      const store = newStore();
      const written = encodeSchema(rootSchema.document);
      await store.commit({ roots: [written.link], blobs: [written.bytes, ...rootSchema.blobs] });
      const snapshot = await store.snapshot();
      const schemas = heldBlobs.rowsOf(rootSchema);
      const titled = schemas.rowsWhere("title", rootSchema.document.title);

      const rows = await queryableOn(store).rowsOf(snapshot, titled.union(schemas));
      expect(sortedLinksOf(rows)).toEqual([written.link, rootSchema.link].toSorted());
    });
  });

  describe("rows joined at a link to others", () => {
    const [sent, kept, lost] = [
      parcelOf({ at: 1, note: "sent" }),
      parcelOf({ at: 2, to: toThere }),
      parcelOf({ at: 3 }),
    ];
    const [first, second, third] = [receiptOf(sent, 10), receiptOf(sent, 11), receiptOf(kept, 12)];
    const stray = receiptOf({ link: linkOf(here) }, 13);
    const joined = receipts.rowsJoinedAt("parcel", parcels);
    const entries = [entryOf(first, sent), entryOf(second, sent), entryOf(third, kept)];

    async function receiptStore() {
      const store = newStore();
      await record(store, sent);
      await hold(store, kept, lost, first, second, third, stray);
      return { store, snapshot: await store.snapshot(), queryable: queryableOn(store) };
    }

    it("are an entry for each row that links to one of the others, which holds the links of the two", async () => {
      const { snapshot, queryable } = await receiptStore();
      const rows = await queryable.rowsOf(snapshot, joined);
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(entries));
      expect(rows.map(({ data }) => data.right.link).toSorted()).toEqual(linksOf([sent, sent, kept]).toSorted());
      expect(await queryable.rowCountOf(snapshot, joined)).toBe(3);
    });

    it("are those whose row on the right is among the rows joined to", async () => {
      const { snapshot, queryable } = await receiptStore();
      const toRecorded = receipts.rowsJoinedAt("parcel", recordedParcels);
      const toThoseThere = receipts.rowsJoinedAt("parcel", parcels.rowsWhere("to", toThere));
      const ofLate = receipts.rowsWhere("at", 11).rowsJoinedAt("parcel", parcels);
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, toRecorded))).toEqual(
        sortedLinksOf([entryOf(first, sent), entryOf(second, sent)]),
      );
      expect(linksOf(await queryable.rowsOf(snapshot, toThoseThere))).toEqual([entryOf(third, kept).link]);
      expect(linksOf(await queryable.rowsOf(snapshot, ofLate))).toEqual([entryOf(second, sent).link]);
    });

    it("give the fields of the row on either side to rows taken of them", async () => {
      const { snapshot, queryable } = await receiptStore();
      const delivery = schema("Delivery", { receivedAt: integer(), note: string(), parcel: link<Parcel>() });
      const deliveries = joined
        .rowsTaking(delivery)
        .fieldAt("receivedAt", "left", "at")
        .fieldAt("note", "right", "note")
        .field("parcel", "right")
        .rows();
      const rows = inOrder(await queryable.rowsOf(snapshot, deliveries), ({ data }) => data.receivedAt);
      expect(rows.map(({ data }) => [data.receivedAt, data.note, data.parcel.link])).toEqual([
        [10, "sent", sent.link],
        [11, "sent", sent.link],
        [12, "", kept.link],
      ]);
    });

    it("are joined of rows taken of others, and again of what is taken of the entries", async () => {
      const { snapshot, queryable } = await receiptStore();
      const parcelsOfReceipts = receipts.rowsTaking(parcelOfReceipt).field("parcel", "parcel").rows();
      const ofTaken = parcelsOfReceipts.rowsJoinedAt("parcel", parcels);
      const reached = ofTaken.rowsTaking(takenParcel).fieldAt("to", "right", "to").fieldAt("parcel", "left", "parcel");
      const reachedThere = reached.rows().rowsJoinedAt("parcel", parcels.rowsWhere("at", 2));

      expect(await queryable.rowCountOf(snapshot, ofTaken)).toBe(2);
      const rows = inOrder(await queryable.rowsOf(snapshot, reached.rows()), ({ data }) => data.parcel.link);
      expect(rows.map(({ data }) => [data.to.link, data.parcel.link])).toEqual(
        [
          [toHere.link, sent.link],
          [toThere.link, kept.link],
        ].toSorted(([, one], [, another]) => comparedRanks(one, another)),
      );
      const twice = reachedThere.rowsTaking(destination).fieldAt("to", "left", "to").rows();
      expect((await queryable.rowsOf(snapshot, twice)).map(({ data }) => data.to.link)).toEqual([toThere.link]);
    });

    it("are compared by the link of the row on a side, and give those links to what reads the rows linked to", async () => {
      const { snapshot, queryable } = await receiptStore();
      const ofSent = joined.rowsWhere("right", new LinkValue(sent.link));
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, ofSent))).toEqual(
        sortedLinksOf([entryOf(first, sent), entryOf(second, sent)]),
      );
      const moments = ofSent.rowsTaking(moment).fieldAt("at", "left", "at").rows();
      const momentsRead = inOrder(await queryable.rowsOf(snapshot, moments), ({ data }) => data.at);
      expect(momentsRead.map(({ data }) => data.at)).toEqual([10, 11]);
      const received = await rowsInOrder(queryable, snapshot, joined.linksAt("right").rowsOf(parcel), "at");
      expect(linksOf(received)).toEqual(linksOf([sent, kept]));
      expect(await queryable.rowCountOf(snapshot, joined.rowsWhere("left", new LinkValue(sent.link)))).toBe(0);
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const { store, snapshot, queryable } = await receiptStore();
      const fourth = receiptOf(lost, 14);
      await hold(store, fourth);
      const later = await store.snapshot();
      expect(await queryable.rowCountOf(later, joined)).toBe(4);
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, joined))).toEqual(sortedLinksOf(entries));
      expect(sortedLinksOf(await queryable.rowsOf(later, joined))).toEqual(
        sortedLinksOf([...entries, entryOf(fourth, lost)]),
      );
    });
  });

  describe("rows joined where fields hold the same", () => {
    const [early, late, heavy, alone] = [
      parcelOf({ at: 1, note: "a" }),
      parcelOf({ at: 2, note: "b", to: toThere }),
      parcelOf({ at: 2, note: "c", weight: 7 }),
      parcelOf({ at: 9, note: "z" }),
    ];
    const [open, shut, ranked, far] = [
      cardOf({ at: 1, name: "a", isOpen: true }),
      cardOf({ at: 2, name: "b" }),
      cardOf({ at: 2, name: "x", rank: 7, to: toThere }),
      cardOf({ at: 8, name: "c", rank: 3, to: toThere }),
    ];
    const joined = parcels.rowsJoinedWhere(cards).same("at", "at").rows();
    const entries = [
      entryOf(early, open),
      entryOf(late, shut),
      entryOf(late, ranked),
      entryOf(heavy, shut),
      entryOf(heavy, ranked),
    ];

    async function storeOfBoth() {
      const store = newStore();
      await hold(store, early, late, heavy, alone, open, shut, ranked, far);
      return { store, snapshot: await store.snapshot(), queryable: queryableOn(store) };
    }

    it("are an entry for each row on the left with each on the right that holds the same, which holds the links of the two", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const rows = await queryable.rowsOf(snapshot, joined);
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(entries));
      expect(rows.map(({ data }) => data.right.link).toSorted()).toEqual(
        linksOf([open, shut, ranked, shut, ranked]).toSorted(),
      );
      expect(await queryable.rowCountOf(snapshot, joined)).toBe(5);
    });

    it("are those of rows that hold the same under each two fields told", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const byBoth = parcels.rowsJoinedWhere(cards).same("at", "at").same("note", "name").rows();
      const byThree = parcels.rowsJoinedWhere(cards).same("at", "at").same("note", "name").same("to", "to").rows();
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, byBoth))).toEqual(
        sortedLinksOf([entryOf(early, open), entryOf(late, shut)]),
      );
      expect(linksOf(await queryable.rowsOf(snapshot, byThree))).toEqual([entryOf(early, open).link]);
    });

    it("are joined by a link, a string, an integer and a boolean, and of rows with themselves", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const byLink = parcels.rowsWhere("at", 2).rowsJoinedWhere(cards.rowsWhere("at", 2)).same("to", "to").rows();
      const byString = parcels.rowsJoinedWhere(cards).same("note", "name").rows();
      const byBoolean = cards.rowsWhere("isOpen", true).rowsJoinedWhere(cards).same("isOpen", "isOpen").rows();
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, byLink))).toEqual(
        sortedLinksOf([entryOf(late, ranked), entryOf(heavy, shut)]),
      );
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, byString))).toEqual(
        sortedLinksOf([entryOf(early, open), entryOf(late, shut), entryOf(heavy, far)]),
      );
      expect(linksOf(await queryable.rowsOf(snapshot, byBoolean))).toEqual([entryOf(open, open).link]);
    });

    it("are none of a row that holds nothing under a field joined, also where the other holds nothing there", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const byWeight = parcels.rowsJoinedWhere(cards).same("weight", "rank").rows();
      expect(linksOf(await queryable.rowsOf(snapshot, byWeight))).toEqual([entryOf(heavy, ranked).link]);
    });

    it("give the fields of the row on either side to rows taken of them", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const named = schema("Named Parcel", { note: string(), name: string(), card: link(), rank: optional(integer()) });
      const namedParcels = joined
        .rowsTaking(named)
        .fieldAt("note", "left", "note")
        .fieldAt("name", "right", "name")
        .field("card", "right")
        .fieldAt("rank", "right", "rank")
        .rows();
      const rows = inOrder(
        await queryable.rowsOf(snapshot, namedParcels),
        ({ data }) => data.note,
        ({ data }) => data.name,
      );
      expect(rows.map(({ data }) => [data.note, data.name, data.card.link, data.rank])).toEqual([
        ["a", "a", open.link, undefined],
        ["b", "b", shut.link, undefined],
        ["b", "x", ranked.link, 7],
        ["c", "b", shut.link, undefined],
        ["c", "x", ranked.link, 7],
      ]);
    });

    it("are joined of rows taken of others, and again of what is taken of the entries", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const named = schema("Name At", { to: link(), name: string() });
      const namesAt = destinations
        .rowsJoinedWhere(cards)
        .same("to", "to")
        .rows()
        .rowsTaking(named)
        .fieldAt("to", "left", "to")
        .fieldAt("name", "right", "name")
        .rows();
      const rows = inOrder(await queryable.rowsOf(snapshot, namesAt), ({ data }) => data.name);
      expect(rows.map(({ data }) => [data.to.link, data.name])).toEqual([
        [toHere.link, "a"],
        [toHere.link, "b"],
        [toThere.link, "c"],
        [toThere.link, "x"],
      ]);

      const again = namesAt.rowsJoinedWhere(parcels).same("name", "note").rows();
      const notes = again.rowsTaking(moment).fieldAt("at", "right", "at").rows();
      const notesRead = inOrder(await queryable.rowsOf(snapshot, notes), ({ data }) => data.at);
      expect(notesRead.map(({ data }) => data.at)).toEqual([1, 2]);
      expect(await queryable.rowCountOf(snapshot, again)).toBe(3);
    });

    it("are compared by the link of the row on a side, and give those links to what reads the rows linked to", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const ofShut = joined.rowsWhere("right", new LinkValue(shut.link));
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, ofShut))).toEqual(
        sortedLinksOf([entryOf(late, shut), entryOf(heavy, shut)]),
      );
      const paired = await rowsInOrder(queryable, snapshot, joined.linksAt("left").rowsOf(parcel), "note");
      expect(linksOf(paired)).toEqual(linksOf([early, late, heavy]));
    });

    it("join a row of a group to the rows of that group alone, and to rows that read none of it", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const withinEach = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) => group.rowsJoinedWhere(group).same("at", "at").rows());
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, withinEach))).toEqual(
        sortedLinksOf([early, late, heavy, alone].map((each) => entryOf(each, each))),
      );
      expect(await queryable.rowCountOf(snapshot, parcels.rowsJoinedWhere(parcels).same("at", "at").rows())).toBe(6);

      const ofEach = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) => group.rowsJoinedWhere(cards).same("at", "at").rows());
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, ofEach))).toEqual(sortedLinksOf(entries));
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const { store, snapshot, queryable } = await storeOfBoth();
      const found = cardOf({ at: 9, name: "found" });
      await hold(store, found);
      const later = await store.snapshot();
      expect(await queryable.rowCountOf(later, joined)).toBe(6);
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, joined))).toEqual(sortedLinksOf(entries));
      expect(sortedLinksOf(await queryable.rowsOf(later, joined))).toEqual(
        sortedLinksOf([...entries, entryOf(alone, found)]),
      );
    });

    it("are none where no two rows hold the same, or one side has no rows", async () => {
      const store = newStore();
      await hold(store, alone, far);
      const [snapshot, queryable] = [await store.snapshot(), queryableOn(store)];
      expect(await queryable.rowsOf(snapshot, joined)).toEqual([]);
      expect(await queryable.rowCountOf(snapshot, receipts.rowsJoinedWhere(parcels).same("at", "at").rows())).toBe(0);
    });
  });

  describe("rows left joined where fields hold the same", () => {
    const [early, late, alone, weightless] = [
      parcelOf({ at: 1, note: "a", weight: 1 }),
      parcelOf({ at: 2, note: "b", weight: 2, to: toThere }),
      parcelOf({ at: 9, note: "z", weight: 9 }),
      parcelOf({ at: 2, note: "w" }),
    ];
    const [open, shut, ranked] = [
      cardOf({ at: 1, name: "a", rank: 1, isOpen: true }),
      cardOf({ at: 2, name: "b", rank: 5 }),
      cardOf({ at: 2, name: "x", to: toThere }),
    ];
    const joined = parcels.rowsLeftJoinedWhere(cards).same("at", "at").rows();
    const entries = [
      leftJoinedEntryOf(early, open),
      leftJoinedEntryOf(late, shut),
      leftJoinedEntryOf(late, ranked),
      leftJoinedEntryOf(alone),
      leftJoinedEntryOf(weightless, shut),
      leftJoinedEntryOf(weightless, ranked),
    ];

    async function storeOfBoth() {
      const store = newStore();
      await hold(store, early, late, alone, weightless, open, shut, ranked);
      return { store, snapshot: await store.snapshot(), queryable: queryableOn(store) };
    }

    it("are an entry for each row on the left with each on the right that holds the same, and one with no right where none does", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const rows = await queryable.rowsOf(snapshot, joined);
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(entries));
      expect(rows.filter(({ data }) => data.right === undefined).map(({ data }) => data.left.link)).toEqual([
        alone.link,
      ]);
      expect(await queryable.rowCountOf(snapshot, joined)).toBe(6);
    });

    it("are those of rows that hold the same under each two fields told, and have no right where the rows differ under one", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const byBoth = parcels.rowsLeftJoinedWhere(cards).same("at", "at").same("to", "to").rows();
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, byBoth))).toEqual(
        sortedLinksOf([
          leftJoinedEntryOf(early, open),
          leftJoinedEntryOf(late, ranked),
          leftJoinedEntryOf(alone),
          leftJoinedEntryOf(weightless, shut),
        ]),
      );
    });

    it("have no right of a row on the left that holds nothing under a field joined, nor a right that holds nothing there", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const byWeight = parcels.rowsLeftJoinedWhere(cards).same("weight", "rank").rows();
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, byWeight))).toEqual(
        sortedLinksOf([
          leftJoinedEntryOf(early, open),
          leftJoinedEntryOf(late),
          leftJoinedEntryOf(alone),
          leftJoinedEntryOf(weightless),
        ]),
      );
    });

    it("give a field of the row on the right to rows that may leave it out, which do where there is no such row", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const named = schema("Parcel With Name", {
        note: string(),
        name: optional(string()),
        card: optional(link()),
        rank: optional(integer()),
      });
      const namedParcels = joined
        .rowsTaking(named)
        .fieldAt("note", "left", "note")
        .fieldAt("name", "right", "name")
        .field("card", "right")
        .fieldAt("rank", "right", "rank")
        .rows();
      const rows = inOrder(
        await queryable.rowsOf(snapshot, namedParcels),
        ({ data }) => data.note,
        ({ data }) => data.name,
      );
      expect(rows.map(({ data }) => [data.note, data.name, data.card?.link, data.rank])).toEqual([
        ["a", "a", open.link, 1],
        ["b", "b", shut.link, 5],
        ["b", "x", ranked.link, undefined],
        ["w", "b", shut.link, 5],
        ["w", "x", ranked.link, undefined],
        ["z", undefined, undefined, undefined],
      ]);
      expect(Object.keys(rows.at(-1)?.data ?? {})).toEqual(["note"]);
    });

    it("hold a row once that is taken of the entries of one row on the left, where the rows on its right give the same", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const met = schema("Met Parcel", { note: string(), metAt: optional(integer()) });
      const metParcels = joined.rowsTaking(met).fieldAt("note", "left", "note").fieldAt("metAt", "right", "at").rows();
      const rows = inOrder(await queryable.rowsOf(snapshot, metParcels), ({ data }) => data.note);
      expect(rows.map(({ data }) => [data.note, data.metAt])).toEqual([
        ["a", 1],
        ["b", 2],
        ["w", 2],
        ["z", undefined],
      ]);
      expect(await queryable.rowCountOf(snapshot, metParcels)).toBe(4);
      expect(await queryable.rowCountOf(snapshot, metParcels.rowsWhere("metAt", 2))).toBe(2);
    });

    it("are compared by the link of the row on a side, and joined again of what is taken of them", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const ofShut = joined.rowsWhere("right", new LinkValue(shut.link));
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, ofShut))).toEqual(
        sortedLinksOf([leftJoinedEntryOf(late, shut), leftJoinedEntryOf(weightless, shut)]),
      );
      const named = schema("Name Of Parcel", { note: string(), name: optional(string()) });
      const names = joined.rowsTaking(named).fieldAt("note", "left", "note").fieldAt("name", "right", "name").rows();
      const again = names.rowsLeftJoinedWhere(parcels).same("name", "note").rows();
      const notes = schema("Notes", { note: string(), at: optional(integer()) });
      const taken = again.rowsTaking(notes).fieldAt("note", "left", "note").fieldAt("at", "right", "at").rows();
      const rows = inOrder(
        await queryable.rowsOf(snapshot, taken),
        ({ data }) => data.note,
        ({ data }) => data.at,
      );
      expect(rows.map(({ data }) => [data.note, data.at])).toEqual([
        ["a", 1],
        ["b", undefined],
        ["b", 2],
        ["w", undefined],
        ["w", 2],
        ["z", undefined],
      ]);
    });

    it("join a row of a group to the rows of that group alone, and to rows that read none of it", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const withinEach = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) => group.rowsLeftJoinedWhere(group.rowsWhere("note", "w")).same("at", "at").rows());
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, withinEach))).toEqual(
        sortedLinksOf([
          leftJoinedEntryOf(early),
          leftJoinedEntryOf(late),
          leftJoinedEntryOf(alone),
          leftJoinedEntryOf(weightless, weightless),
        ]),
      );

      const ofEach = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) => group.rowsLeftJoinedWhere(cards).same("at", "at").rows());
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, ofEach))).toEqual(sortedLinksOf(entries));
    });

    it("are those of the snapshot read, where an entry has no right while no row of that snapshot holds the same", async () => {
      const { store, snapshot, queryable } = await storeOfBoth();
      const found = cardOf({ at: 9, name: "found" });
      await hold(store, found);
      const later = await store.snapshot();
      const withFound = entries.map((entry) =>
        entry.link === leftJoinedEntryOf(alone).link ? leftJoinedEntryOf(alone, found) : entry,
      );
      expect(sortedLinksOf(await queryable.rowsOf(later, joined))).toEqual(sortedLinksOf(withFound));
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, joined))).toEqual(sortedLinksOf(entries));
      expect(await queryable.rowCountOf(later, joined)).toBe(6);
    });

    it("are an entry with no right for each row on the left where there are no rows on the right, and none where there are none on the left", async () => {
      const store = newStore();
      await hold(store, early, alone);
      const [snapshot, queryable] = [await store.snapshot(), queryableOn(store)];
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, joined))).toEqual(
        sortedLinksOf([leftJoinedEntryOf(early), leftJoinedEntryOf(alone)]),
      );
      const ofNone = cards.rowsLeftJoinedWhere(parcels).same("at", "at").rows();
      expect(await queryable.rowsOf(snapshot, ofNone)).toEqual([]);
      expect(await queryable.rowCountOf(snapshot, ofNone)).toBe(0);
    });
  });

  describe("rows joined at the links and at the closure of what a link leads to", () => {
    const [sent, kept] = [parcelOf({ at: 1, note: "sent" }), parcelOf({ at: 2, to: toThere })];
    const [first, second] = [receiptOf(sent, 10), receiptOf(kept, 11)];
    const stray = receiptOf({ link: linkOf(here) }, 12);
    const ofLinks = receipts.rowsJoinedAtLinksOf("parcel", heldBlobs);
    const ofClosure = receipts.rowsJoinedAtClosureOf("parcel", heldBlobs);
    const [toParcelSchema, hereBlob, thereBlob] = [
      { link: parcel.link },
      { link: linkOf(here) },
      { link: linkOf(there) },
    ];
    const linkEntries = [
      entryOf(first, toParcelSchema),
      entryOf(first, hereBlob),
      entryOf(second, toParcelSchema),
      entryOf(second, thereBlob),
    ];

    async function receiptStore() {
      const store = newStore();
      await record(store, sent);
      await hold(store, kept, first, second, stray);
      return { store, snapshot: await store.snapshot(), queryable: queryableOn(store) };
    }

    const closureEntriesOf = async (store: Store, left: EncodedObject, linked: { readonly link: Link<unknown> }) =>
      [...(await store.closure(linked.link)).keys()].map((link) => entryOf(left, { link }));

    it("are an entry for each link that the blob linked to holds, that of its schema among them, and none of a blob that is no object", async () => {
      const { snapshot, queryable } = await receiptStore();
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, ofLinks))).toEqual(sortedLinksOf(linkEntries));
      expect(await queryable.rowCountOf(snapshot, ofLinks)).toBe(4);
    });

    it("are an entry for each blob in the closure of the blob linked to, itself among them, also where it is no object", async () => {
      const { store, snapshot, queryable } = await receiptStore();
      const entries = [
        ...(await closureEntriesOf(store, first, sent)),
        ...(await closureEntriesOf(store, second, kept)),
        entryOf(stray, hereBlob),
      ];
      expect(entries.map(({ data }) => data.right.link)).toEqual(
        expect.arrayContaining([sent.link, parcel.link, rootSchema.link, linkOf(there)]),
      );
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, ofClosure))).toEqual(sortedLinksOf(entries));
      expect(await queryable.rowCountOf(snapshot, ofClosure)).toBe(entries.length);
    });

    it("are those whose right is among the members joined to, be they rows or links", async () => {
      const { snapshot, queryable } = await receiptStore();
      const recorded = heldBlobs.rowsOf(recordSchema).linksAt("object");
      const read = async (rows: typeof ofLinks) => sortedLinksOf(await queryable.rowsOf(snapshot, rows));
      expect(await read(receipts.rowsJoinedAtLinksOf("parcel", heldBlobs.rowsOf(rootSchema)))).toEqual(
        sortedLinksOf([entryOf(first, toParcelSchema), entryOf(second, toParcelSchema)]),
      );
      expect(await read(receipts.rowsJoinedAtClosureOf("parcel", parcels))).toEqual(
        sortedLinksOf([entryOf(first, sent), entryOf(second, kept)]),
      );
      expect(await read(receipts.rowsJoinedAtClosureOf("parcel", recorded))).toEqual([entryOf(first, sent).link]);
      expect(await read(receipts.rowsJoinedAtLinksOf("parcel", recorded))).toEqual([]);
      expect(await read(receipts.rowsJoinedAt("parcel", recorded))).toEqual([entryOf(first, sent).link]);
      expect(await read(receipts.rowsJoinedAt("parcel", heldBlobs))).toEqual(
        sortedLinksOf([entryOf(first, sent), entryOf(second, kept), entryOf(stray, hereBlob)]),
      );
    });

    it("are one entry of a link that the blob linked to holds twice", async () => {
      const { store, queryable } = await receiptStore();
      const twice = cardOf({ at: 9, to: toThere, extra: [toThere, { again: toThere }] });
      const ofTwice = receiptOf(twice, 13);
      await hold(store, twice, ofTwice);
      const rows = await queryable.rowsOf(
        await store.snapshot(),
        ofLinks.rowsWhere("left", new LinkValue(ofTwice.link)),
      );
      expect(sortedLinksOf(rows)).toEqual(
        sortedLinksOf([entryOf(ofTwice, { link: card.link }), entryOf(ofTwice, thereBlob)]),
      );
    });

    it("give the fields of the row on either side to rows taken of them, where they are joined to rows", async () => {
      const { snapshot, queryable } = await receiptStore();
      const titled = schema("Titled Receipt", { at: integer(), title: string() });
      const titles = receipts
        .rowsJoinedAtLinksOf("parcel", heldBlobs.rowsOf(rootSchema))
        .rowsTaking(titled)
        .fieldAt("at", "left", "at")
        .fieldAt("title", "right", "title")
        .rows();
      const titlesRead = inOrder(await queryable.rowsOf(snapshot, titles), ({ data }) => data.at);
      expect(titlesRead.map(({ data }) => [data.at, data.title])).toEqual([
        [10, "Parcel"],
        [11, "Parcel"],
      ]);
      const notes = receipts
        .rowsJoinedAtClosureOf("parcel", parcels)
        .rowsTaking(titled)
        .fieldAt("at", "left", "at")
        .fieldAt("title", "right", "note")
        .rows();
      const notesRead = inOrder(await queryable.rowsOf(snapshot, notes), ({ data }) => data.at);
      expect(notesRead.map(({ data }) => [data.at, data.title])).toEqual([
        [10, "sent"],
        [11, ""],
      ]);
    });

    it("are joined again at the link that rows taken of them hold, which reaches what is two links away", async () => {
      const { snapshot, queryable } = await receiptStore();
      const reached = ofLinks.rowsTaking(destination).field("to", "right").rows();
      const twoAway = reached.rowsJoinedAtLinksOf("to", heldBlobs).rowsTaking(destination).field("to", "right").rows();
      expect((await queryable.rowsOf(snapshot, twoAway)).map(({ data }) => data.to.link)).toEqual([rootSchema.link]);
      expect(await queryable.rowCountOf(snapshot, reached.rowsJoinedAtLinksOf("to", heldBlobs))).toBe(1);
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const { store, snapshot, queryable } = await receiptStore();
      const [lost, heldCountBefore] = [parcelOf({ at: 3 }), await queryable.rowCountOf(snapshot, ofClosure)];
      const third = receiptOf(lost, 14);
      await hold(store, lost, third);
      const later = await store.snapshot();
      expect(sortedLinksOf(await queryable.rowsOf(later, ofLinks))).toEqual(
        sortedLinksOf([...linkEntries, entryOf(third, toParcelSchema), entryOf(third, hereBlob)]),
      );
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, ofLinks))).toEqual(sortedLinksOf(linkEntries));
      expect(await queryable.rowCountOf(snapshot, ofClosure)).toBe(heldCountBefore);
      expect(await queryable.rowCountOf(later, ofClosure)).toBe(
        heldCountBefore + (await closureEntriesOf(store, third, lost)).length,
      );
    });
  });

  describe("rows put in order", () => {
    const byAt = inOrder(variedParcels, ({ data }) => data.at);
    const ordered = recordedParcels.orderedBy("at");

    it("are an ordered row for each row, which holds its link and its index, the indexes from zero with none left out", async () => {
      const { snapshot, queryable } = await recordedStore();
      const rows = await queryable.rowsOf(snapshot, ordered);
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(byAt.map((parcel, index) => orderedRowOf(index, parcel))));
      expect(rowsInIndexOrder(rows).map(({ data }) => data.index)).toEqual([0, 1, 2, 3, 4]);
      expect(await queryable.rowCountOf(snapshot, ordered)).toBe(variedParcels.length);
    });

    it("are compared as other rows are, so those within a range of indexes are a part of the order", async () => {
      const { snapshot, queryable } = await recordedStore();
      const read = async (rows: typeof ordered) => linksOf(await rowsInOrderOf(queryable, snapshot, rows));

      expect(await read(ordered.rowsWithin("index", 1, 3))).toEqual(linksOf(byAt.slice(1, 3)));
      expect(await read(ordered.rowsWithin("index", -2, 2))).toEqual(linksOf(byAt.slice(0, 2)));
      expect(await read(ordered.rowsWithin("index", 3, 99))).toEqual(linksOf(byAt.slice(3)));
      expect(await read(ordered.rowsWithin("index", 2, 2))).toEqual([]);
      expect(await read(ordered.rowsWithin("index", 4, 1))).toEqual([]);
      expect(await read(ordered.rowsWithin("index", -9, -1))).toEqual([]);
      expect(await read(ordered.rowsWhere("index", 0))).toEqual(linksOf(byAt.slice(0, 1)));
      expect(await read(ordered.rowsWithin("index", 0, 4).rowsWithin("index", 2, 9))).toEqual(
        linksOf(byAt.slice(2, 4)),
      );
      expect(await queryable.rowCountOf(snapshot, ordered.rowsWithin("index", 1, 3))).toBe(2);
    });

    it("hold the index of a row among the rows that were put in order, whatever they are compared by after", async () => {
      const { snapshot, queryable } = await recordedStore();
      const there = byAt.filter(({ data }) => data.to.link === toThere.link);
      const indexesOf = async (rows: typeof ordered) =>
        rowsInIndexOrder(await queryable.rowsOf(snapshot, rows)).map(({ data }) => data.index);

      expect(await indexesOf(recordedParcels.rowsWhere("to", toThere).orderedBy("at"))).toEqual([0, 1]);
      expect(await indexesOf(ordered.rowsWithin("index", 3, 5))).toEqual([3, 4]);
      expect(there.map((parcel) => byAt.indexOf(parcel))).toEqual([3, 4]);
    });

    it("give the fields of the row each is of to rows taken of them, also where those rows were taken of others", async () => {
      const { snapshot, queryable } = await recordedStore();
      const noteAtIndex = schema("Note At Index", { index: integer(), note: string() });
      const notes = ordered
        .rowsWithin("index", 1, 4)
        .rowsTaking(noteAtIndex)
        .field("index", "index")
        .fieldAt("note", "row", "note")
        .rows();
      expect(rowsInIndexOrder(await queryable.rowsOf(snapshot, notes)).map(({ data }) => data)).toEqual(
        byAt.slice(1, 4).map(({ data }, at) => ({ index: at + 1, note: data.note })),
      );

      const destinationAtIndex = schema("Destination At Index", { index: integer(), to: link() });
      const destinationsInOrder = destinations
        .orderedBy("to")
        .rowsTaking(destinationAtIndex)
        .field("index", "index")
        .fieldAt("to", "row", "to")
        .rows();
      const read = rowsInIndexOrder(await queryable.rowsOf(snapshot, destinationsInOrder));
      expect(read.map(({ data }) => [data.index, data.to.link])).toEqual(
        [toHere.link, toThere.link].toSorted().map((to, index) => [index, to]),
      );
      const first = destinations.orderedBy("to").rowsWithin("index", 0, 1);
      expect(await queryable.rowCountOf(snapshot, first)).toBe(1);
    });

    it("give a field that the row each is of may leave out to rows that may leave it out as well", async () => {
      const { snapshot, queryable } = await recordedStore();
      const weighed = schema("Weighed", { at: integer(), weight: optional(integer()) });
      const weightAtIndex = schema("Weight At Index", { index: integer(), weight: optional(integer()) });
      const weights = recordedParcels.rowsTaking(weighed).field("at", "at").field("weight", "weight").rows();
      const page = weights
        .orderedBy("at")
        .rowsWithin("index", 1, 4)
        .rowsTaking(weightAtIndex)
        .field("index", "index")
        .fieldAt("weight", "row", "weight")
        .rows();

      const rows = rowsInIndexOrder(await queryable.rowsOf(snapshot, page));
      expect(linksOf(rows)).toEqual(
        linksOf(
          [{ index: 1 }, { index: 2, weight: 24 }, { index: 3, weight: 2 }].map((data) =>
            encodeObject(weightAtIndex, data),
          ),
        ),
      );
      expect(rows.map(({ data }) => data.weight)).toEqual([undefined, 24, 2]);
    });

    it("are entries in order as well, by the links of the rows on their sides", async () => {
      const store = newStore();
      const [sent, kept] = [parcelOf({ at: 1 }), parcelOf({ at: 2 })];
      const written = [receiptOf(sent, 10), receiptOf(kept, 11), receiptOf(sent, 12)];
      await hold(store, sent, kept, ...written);
      const receiptAtIndex = schema("Receipt At Index", { index: integer(), receipt: link(), parcel: link() });
      const receiptsInOrder = receipts
        .rowsJoinedAt("parcel", parcels)
        .orderedBy("right", "left")
        .rowsTaking(receiptAtIndex)
        .field("index", "index")
        .fieldAt("receipt", "row", "left")
        .fieldAt("parcel", "row", "right")
        .rows();

      const rows = rowsInIndexOrder(await queryableOn(store).rowsOf(await store.snapshot(), receiptsInOrder));
      expect(rows.map(({ data }) => [data.parcel.link, data.receipt.link])).toEqual(
        inOrder(
          written,
          ({ data }) => data.parcel.link,
          ({ link }) => link,
        ).map(({ data, link }) => [data.parcel.link, link]),
      );
    });

    it("are not read as the rows they link to where a union of two orders tells none, and nothing is read before that is told", async () => {
      const { snapshot, queryable } = await recordedStore();
      const rowsRead: unknown[] = [];
      const recording: Queryable = {
        rowsOf(readSnapshot, rows) {
          rowsRead.push(rows);
          return queryable.rowsOf(readSnapshot, rows);
        },
        rowCountOf: (readSnapshot, rows) => queryable.rowCountOf(readSnapshot, rows),
      };
      await expect(rowsInOrderOf(recording, snapshot, ordered.union(ordered))).rejects.toThrow(
        "nothing tells which rows these ordered rows are of",
      );
      expect(rowsRead).toEqual([]);
    });

    it("are those of the snapshot read, where a row holds the index it had among the rows of that snapshot", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const [late, early] = [parcelOf({ at: 9 }), parcelOf({ at: 3 })];
      const inOrderOfAt = parcels.orderedBy("at");
      await hold(store, late);
      const before = await store.snapshot();
      await hold(store, early);
      const after = await store.snapshot();

      expect(sortedLinksOf(await queryable.rowsOf(after, inOrderOfAt))).toEqual(
        sortedLinksOf([orderedRowOf(0, early), orderedRowOf(1, late)]),
      );
      expect(linksOf(await queryable.rowsOf(before, inOrderOfAt))).toEqual([orderedRowOf(0, late).link]);
      expect(linksOf(await rowsInOrderOf(queryable, after, inOrderOfAt.rowsWithin("index", 0, 1)))).toEqual([
        early.link,
      ]);
    });

    it("are none where there are no rows", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      expect(await queryable.rowsOf(await store.snapshot(), cards.orderedBy("at"))).toEqual([]);
      expect(await rowsInOrder(queryable, await store.snapshot(), cards, "at")).toEqual([]);
    });

    it("are in the order of bytes one byte after another, those that others begin with first, and of a boolean with false first", async () => {
      const sealed = schema("Sealed", { seal: bytes(), isOpen: boolean() });
      const [long, short, high, open] = [
        encodeObject(sealed, { seal: Uint8Array.of(1, 1), isOpen: false }),
        encodeObject(sealed, { seal: Uint8Array.of(1), isOpen: false }),
        encodeObject(sealed, { seal: Uint8Array.of(2), isOpen: false }),
        encodeObject(sealed, { seal: Uint8Array.of(), isOpen: true }),
      ];
      const written = [long, short, high, open];
      const store = newStore();
      const queryable = queryableOn(store);
      await store.commit({ roots: linksOf(written), blobs: [...written.map(({ bytes }) => bytes), ...sealed.blobs] });
      const snapshot = await store.snapshot();
      const rows = heldBlobs.rowsOf(sealed);

      expect(linksOf(await rowsInOrder(queryable, snapshot, rows, "seal"))).toEqual(linksOf([open, short, long, high]));
      expect(linksOf(await rowsInOrder(queryable, snapshot, rows, "isOpen"))).toEqual(
        linksOf([short, long, high, open]),
      );
      expect(linksOf(await rowsInOrder(queryable, snapshot, rows, descending("isOpen")))).toEqual(
        linksOf([open, short, long, high]),
      );
    });
  });

  describe("the rows given of each group", () => {
    const sent = [
      parcelOf({ to: toHere, at: 10 }),
      parcelOf({ to: toHere, at: 20 }),
      parcelOf({ to: toHere, at: 30, note: "late" }),
      parcelOf({ to: toThere, at: 40 }),
      parcelOf({ to: toThere, at: 5 }),
    ] as const;
    const [atTen, atTwenty, late, atForty, atFive] = sent;
    const firstByAt = (group: Rows<DataOf<typeof parcel>>) => group.orderedBy("at").rowsWithin("index", 0, 1);

    async function storeOfSent() {
      const store = newStore();
      await hold(store, ...sent);
      return { snapshot: await store.snapshot(), queryable: queryableOn(store) };
    }

    it("are what is given of the rows that hold each value under the field, put together", async () => {
      const { snapshot, queryable } = await storeOfSent();
      const inOrderOfEach = parcels.groupedBy("to").rowsOfEachGroup((group) => group.orderedBy("at"));
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, inOrderOfEach))).toEqual(
        sortedLinksOf([
          orderedRowOf(0, atTen),
          orderedRowOf(1, atTwenty),
          orderedRowOf(2, late),
          orderedRowOf(0, atFive),
          orderedRowOf(1, atForty),
        ]),
      );

      const firstOfEach = parcels.groupedBy("to").rowsOfEachGroup(firstByAt);
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, firstOfEach))).toEqual(
        sortedLinksOf([orderedRowOf(0, atTen), orderedRowOf(0, atFive)]),
      );
      expect(await queryable.rowCountOf(snapshot, firstOfEach)).toBe(2);
    });

    it("are the rows grouped where each group gives its own", async () => {
      const { snapshot, queryable } = await storeOfSent();
      const each = parcels.groupedBy("to").rowsOfEachGroup((group) => group);
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, each))).toEqual(sortedLinksOf(sent));
    });

    it("are read of a group as of other rows: compared, put together and taken of", async () => {
      const { snapshot, queryable } = await storeOfSent();
      const chosen = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) =>
          group.rowsWithin("at", 5, 11).union(group.rowsWhere("note", "late")).orderedBy("at"),
        );
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, chosen))).toEqual(
        sortedLinksOf([orderedRowOf(0, atTen), orderedRowOf(1, late), orderedRowOf(0, atFive)]),
      );

      const earliest = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) =>
          firstByAt(group)
            .rowsTaking(parcel)
            .fieldAt("at", "row", "at")
            .fieldAt("to", "row", "to")
            .fieldAt("weight", "row", "weight")
            .fieldAt("note", "row", "note")
            .rows(),
        );
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, earliest))).toEqual(sortedLinksOf([atTen, atFive]));
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, earliest.rowsWhere("to", toThere)))).toEqual([atFive.link]);
    });

    it("hold a row once that two groups give", async () => {
      const { snapshot, queryable } = await storeOfSent();
      const noted = schema("Noted", { note: string() });
      const notes = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) => group.rowsTaking(noted).field("note", "note").rows());
      const rows = await queryable.rowsOf(snapshot, notes);
      expect(rows.map(({ data }) => data.note).toSorted()).toEqual(["", "late"]);
      expect(await queryable.rowCountOf(snapshot, notes)).toBe(2);
    });

    it("are given of the groups of a link, a string, an integer and a boolean", async () => {
      const store = newStore();
      const [openHere, shutThere, openThere, shutHere] = [
        cardOf({ name: "a", isOpen: true, at: 1, to: toHere }),
        cardOf({ name: "b", isOpen: false, at: 1, to: toThere }),
        cardOf({ name: "c", isOpen: true, at: 2, to: toThere }),
        cardOf({ name: "d", isOpen: false, at: 2, to: toHere }),
      ] as const;
      await hold(store, openHere, shutThere, openThere, shutHere);
      const [snapshot, queryable] = [await store.snapshot(), queryableOn(store)];
      const firstByName = (group: Rows<DataOf<typeof card>>) => group.orderedBy("name").rowsWithin("index", 0, 1);
      const firstsOf = async (firstOfEach: ReturnType<typeof firstByName>) =>
        (await queryable.rowsOf(snapshot, firstOfEach)).map(({ data }) => data.row.link).toSorted();

      expect(await firstsOf(cards.groupedBy("to").rowsOfEachGroup(firstByName))).toEqual(
        sortedLinksOf([openHere, shutThere]),
      );
      expect(await firstsOf(cards.groupedBy("name").rowsOfEachGroup(firstByName))).toEqual(
        sortedLinksOf([openHere, shutThere, openThere, shutHere]),
      );
      expect(await firstsOf(cards.groupedBy("at").rowsOfEachGroup(firstByName))).toEqual(
        sortedLinksOf([openHere, openThere]),
      );
      expect(await firstsOf(cards.groupedBy("isOpen").rowsOfEachGroup(firstByName))).toEqual(
        sortedLinksOf([openHere, shutThere]),
      );
    });

    it("join a row of a group to the rows of that group alone", async () => {
      const store = newStore();
      const linked = receiptOf(atTen, 2);
      const [inOneGroup, inAnother] = [receiptOf(linked, 2), receiptOf(linked, 1)];
      await hold(store, atTen, linked, inOneGroup, inAnother);
      const [snapshot, queryable] = [await store.snapshot(), queryableOn(store)];

      const joinedInEach = receipts.groupedBy("at").rowsOfEachGroup((group) => group.rowsJoinedAt("parcel", group));
      expect(linksOf(await queryable.rowsOf(snapshot, joinedInEach))).toEqual([entryOf(inOneGroup, linked).link]);
      expect(sortedLinksOf(await queryable.rowsOf(snapshot, receipts.rowsJoinedAt("parcel", receipts)))).toEqual(
        sortedLinksOf([entryOf(inOneGroup, linked), entryOf(inAnother, linked)]),
      );
    });

    it("read what the rows of a group link to, which is in each group that links to it", async () => {
      const store = newStore();
      const written = [receiptOf(atTen, 1), receiptOf(atTwenty, 1), receiptOf(atTwenty, 2), receiptOf(late, 2)];
      await hold(store, atTen, atTwenty, late, ...written);
      const parcelsInOrder = receipts
        .groupedBy("at")
        .rowsOfEachGroup((group) => group.linksAt("parcel").rowsOf(parcel).orderedBy("at"));

      expect(sortedLinksOf(await queryableOn(store).rowsOf(await store.snapshot(), parcelsInOrder))).toEqual(
        sortedLinksOf([
          orderedRowOf(0, atTen),
          orderedRowOf(1, atTwenty),
          orderedRowOf(0, atTwenty),
          orderedRowOf(1, late),
        ]),
      );
    });

    it("are given of the groups within a group, each a part of that group alone", async () => {
      const { snapshot, queryable } = await storeOfSent();
      const firstsOf = async (firstOfEach: ReturnType<typeof firstByAt>) =>
        (await queryable.rowsOf(snapshot, firstOfEach)).map(({ data }) => data.row.link).toSorted();
      const firstOfEachNote = (group: Rows<DataOf<typeof parcel>>) =>
        group.groupedBy("note").rowsOfEachGroup(firstByAt);

      expect(await firstsOf(parcels.groupedBy("to").rowsOfEachGroup(firstOfEachNote))).toEqual(
        sortedLinksOf([atTen, late, atFive]),
      );
      expect(await firstsOf(firstOfEachNote(parcels))).toEqual(sortedLinksOf([late, atFive]));
    });

    it("are those of the snapshot read, where a group holds the rows it had in that snapshot", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const firstOfEach = parcels.groupedBy("to").rowsOfEachGroup(firstByAt);
      await hold(store, atTwenty);
      const before = await store.snapshot();
      await hold(store, atTen, atForty);
      const after = await store.snapshot();

      expect(sortedLinksOf(await queryable.rowsOf(after, firstOfEach))).toEqual(
        sortedLinksOf([orderedRowOf(0, atTen), orderedRowOf(0, atForty)]),
      );
      expect(linksOf(await queryable.rowsOf(before, firstOfEach))).toEqual([orderedRowOf(0, atTwenty).link]);
    });

    it("are none where there are no rows to group", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const firstOfEach = parcels.groupedBy("to").rowsOfEachGroup(firstByAt);
      expect(await queryable.rowsOf(await store.snapshot(), firstOfEach)).toEqual([]);
      expect(await queryable.rowCountOf(await store.snapshot(), firstOfEach)).toBe(0);
    });

    it("are refused where the rows of a group are read outside what is given of that group, whether or not there are rows to group", async () => {
      const emptyStore = newStore();
      const empty = { snapshot: await emptyStore.snapshot(), queryable: queryableOn(emptyStore) };
      const rowsOfGroups: Rows<DataOf<typeof parcel>>[] = [];
      parcels.groupedBy("to").rowsOfEachGroup((group) => {
        rowsOfGroups.push(group);
        return group;
      });
      const [group] = rowsOfGroups as [Rows<DataOf<typeof parcel>>];
      const givenOfAnotherGroup = parcels.groupedBy("at").rowsOfEachGroup((another) => another.union(group));
      const refusal = "the rows of a group of Parcel are read outside what is given of each group";

      for (const { snapshot, queryable } of [await storeOfSent(), empty])
        for (const rows of [group, group.rowsWhere("at", 10), parcels.union(group), givenOfAnotherGroup]) {
          await expect(queryable.rowsOf(snapshot, rows)).rejects.toThrow(refusal);
          await expect(queryable.rowCountOf(snapshot, rows)).rejects.toThrow(refusal);
        }
    });
  });

  describe("rows within a range of a field", () => {
    it("are those of the rows compared that hold an integer from the start on and below the end", async () => {
      const { snapshot, queryable } = await recordedStore();
      const atsWithin = async (start: number, end: number) =>
        (await rowsInOrder(queryable, snapshot, recordedParcels.rowsWithin("at", start, end), "at")).map(
          ({ data }) => data.at,
        );

      expect(await atsWithin(5, 23)).toEqual([5, 7]);
      expect(await atsWithin(6, 24)).toEqual([7, 23]);
      expect(await atsWithin(-10, 5)).toEqual([]);
      expect(await atsWithin(23, 23)).toEqual([]);
      expect(await atsWithin(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).toEqual([5, 7, 23, 300, 70_000]);
      expect(await queryable.rowCountOf(snapshot, recordedParcels.rowsWithin("at", 5, 301))).toBe(4);
    });

    it("are those of rows taken of others that hold one", async () => {
      const { snapshot, queryable } = await recordedStore();
      const moments = recordedParcels.rowsTaking(moment).field("at", "at").rows();
      const rows = inOrder(await queryable.rowsOf(snapshot, moments.rowsWithin("at", 7, 301)), ({ data }) => data.at);
      expect(rows.map(({ data }) => data.at)).toEqual([7, 23, 300]);
    });
  });
}
