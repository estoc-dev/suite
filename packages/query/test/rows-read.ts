import { Collection, computeCollectionName, readClosedCollection } from "@estoc/collection";
import {
  type Blob,
  Closure,
  DataObject,
  type DataOf,
  type DataWithTargetsOf,
  DecodedObject,
  decodeBlob,
  emptyScope,
  encodeObject,
  type Field,
  type Link,
  LinkValue,
  ObjectValue,
  objectFitting,
  objectFormat,
  SchemaObject,
  Scope,
  schemaRoot,
  setOf,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { array, boolean, bytes, integer, link, optional, schema, set, string, unixMilliseconds } from "@estoc/schema";
import { type Batch, BlobsBackend, type Snapshot, type SqliteStore, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { assert, describe, expect, expectTypeOf, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { holdUnderRoot } from "../../store/test/hold-under-root.ts";
import {
  arrivals,
  ascending,
  type Bound,
  blobType,
  descending,
  FunctionTable,
  heldBlobSchema,
  heldBlobs,
  type heldObjectSchema,
  heldObjects,
  type InputReads,
  inputOf,
  joinedRowSchema,
  leftJoinedRowSchema,
  linkSchema,
  type MemberType,
  membersTold,
  NamedFunction,
  type OrderingField,
  objectType,
  orderedRowSchema,
  type Query,
  type Queryable,
  QueryableSnapshot,
  type RowQuery,
  readQuery,
  roots,
  rowsInIndexOrder,
  rowType,
  unnestedRowSchema,
} from "../src/index.ts";
import { inputTellingNoArrival } from "./inputs.ts";
import { readRows } from "./read-rows.ts";
import { heldRowsInOrder } from "./rows-held.ts";

const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
const [here, there] = [utf8("here"), utf8("there")];
const [toHere, toThere] = [new LinkValue(here.link), new LinkValue(there.link)];

const card = schema("Card", {
  at: integer(),
  to: link(),
  isOpen: boolean(),
  name: string(),
  seal: optional(bytes()),
  rank: optional(integer()),
  tags: set(string()),
  lines: array(integer()),
  others: array(link()),
});
const cards = heldBlobs.rowsOf(card);

type Card = DataObject<typeof card>;

const cardOf = (data: Partial<DataWithTargetsOf<typeof card>>): Card =>
  encodeObject(card, {
    at: 0,
    to: here,
    isOpen: false,
    name: "",
    tags: setOf<string>([]),
    lines: [],
    others: [],
    ...data,
  });

const variedCards: readonly [Card, Card, Card, ...Card[]] = [
  cardOf({ at: 300, rank: 2, to: there }),
  cardOf({ at: 5, rank: 2 }),
  cardOf({ at: 5, isOpen: true }),
  cardOf({ at: 70_000, rank: 0, name: "Zoë", seal: Uint8Array.of(0, 255), tags: setOf(["b", "a"]), lines: [3, 1, 3] }),
  cardOf({ at: 2 ** 40, rank: 24, others: [there] }),
  cardOf({ at: 23, rank: 2 }),
];

const parcel = schema("Parcel", { at: integer(), to: link(), weight: optional(integer()), note: string() });
const parcels = heldBlobs.rowsOf(parcel);
const other = schema("Other", { at: integer() });

type Parcel = DataObject<typeof parcel>;

const parcelOf = (data: Partial<DataWithTargetsOf<typeof parcel>>): Parcel =>
  encodeObject(parcel, { at: 0, to: here, note: "", ...data });

const variedParcels: readonly [Parcel, Parcel, ...Parcel[]] = [
  parcelOf({ at: 300, weight: 2, to: there }),
  parcelOf({ at: 5, weight: 2, note: "fragile" }),
  parcelOf({ at: 7 }),
  parcelOf({ at: 70_000, weight: 0, to: there, note: "Zoë" }),
  parcelOf({ at: 23, weight: 24 }),
];

const rootParcels = roots.rowsOf(parcel);

const label = schema("Label", { note: string(), to: link() });

const labelsOfParcel = new NamedFunction(crypto.randomUUID(), "labels", label, async function* (tagged) {
  const object = objectFitting(tagged, parcel);
  if (object === undefined) return;
  const { note, to, weight } = object.data;
  yield { note, to: await tagged.readLinkedBlob(to.link) };
  if (weight === 0) throw new Error("a parcel of no weight is given no label");
});

const labels = heldBlobs.rowsOfFunction(labelsOfParcel);

const labelOf = (note: string, to: Blob) => encodeObject(label, { note, to });

const takenParcel = schema("Taken Parcel", { to: link(), parcel: link() });
const takenParcels = rootParcels.rowsTaking(takenParcel, (taking) => [taking.field("to", "to"), taking.link("parcel")]);

const destination = schema("Destination", { to: link() });
const destinations = parcels.rowsTaking(destination, (taking) => [taking.field("to", "to")]);
const destinationOf = (to: Blob) => encodeObject(destination, { to });
const destinationsWritten = [destinationOf(here), destinationOf(there)];

const receipt = schema("Receipt", { parcel: link<Parcel>(), at: integer() });
const parcelOfReceipt = schema("Parcel Of Receipt", { parcel: link<Parcel>() });

const receipts = heldBlobs.rowsOf(receipt);

const receiptOf = (linked: Blob, at: number) =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: some receipts here link under parcel to a blob that is no parcel, as one written elsewhere can.
  encodeObject(receipt, { parcel: linked as Blob & { readonly link: Link<Parcel> }, at });

type RowReference = { readonly link: Link<unknown> };

/** why: a row that is read is told by its link, which is that of its bytes, so one expected is written of links alone. */
const rowWrittenOf = (rowSchema: SchemaObject, data: ValueMap): RowReference =>
  new DecodedObject(objectFormat.encode(new ObjectValue(rowSchema.link, data)));

const joinedRowOf = (left: RowReference, right: RowReference) => ({
  link: rowWrittenOf(joinedRowSchema(), { left: new LinkValue(left.link), right: new LinkValue(right.link) }).link,
  left: left.link,
});

const linkRowOf = (linked: RowReference) => rowWrittenOf(linkSchema(), { link: new LinkValue(linked.link) });

const leftJoinedRowOf = (left: RowReference, right?: RowReference) =>
  rowWrittenOf(
    leftJoinedRowSchema<SchemaObject, unknown>(),
    right === undefined
      ? { left: new LinkValue(left.link) }
      : { left: new LinkValue(left.link), right: new LinkValue(right.link) },
  );

const moment = schema("Moment", { at: integer() });

const span = schema("Span", { name: string(), first: optional(integer()), last: optional(integer()) });
const spans = heldBlobs.rowsOf(span);
const writtenSpans = [
  { name: "even", first: 4, last: 4 },
  { name: "rising", first: -3, last: 70_000 },
  { name: "falling", first: 2 ** 40, last: 1 },
  { name: "opened", first: 4 },
  { name: "closed", last: 4 },
  { name: "empty" },
].map((data) => encodeObject(span, data));

const route = schema("Route", { name: string(), stops: array(link()), hubs: set(link()) });
const routes = heldBlobs.rowsOf(route);
const routeOf = (name: string, stops: readonly Blob[], hubs: readonly Blob[]) =>
  encodeObject(route, { name, stops, hubs: setOf(hubs) });

const unnestedRowOf = (row: RowReference, index: number, item: LinkValue<unknown>) =>
  rowWrittenOf(unnestedRowSchema(), { row: new LinkValue(row.link), index, item });

const orderedRowOf = (index: number, row: RowReference) =>
  rowWrittenOf(orderedRowSchema(), { index, row: new LinkValue(row.link) });

const newStore = (): SqliteStore => new Store(new BlobsBackend(memoryDatabase()));

const misfitOf = async (namedSchema: SchemaObject, data: ValueMap) =>
  new TaggedObject(
    new DecodedObject(objectFormat.encode(new ObjectValue(namedSchema.link, data))),
    await emptyScope.readExtended([namedSchema, schemaRoot]),
  );

const hold = (store: SqliteStore, ...written: readonly TaggedObject[]) => store.commit({ roots: written, at: 0 });

const linksOf = (rows: Iterable<RowReference>) => Array.from(rows, ({ link }) => link);

async function sortedLinksOfClosures(written: readonly TaggedObject[]) {
  const held = new Set<Link<unknown>>();
  for (const object of written) for (const reached of (await Closure.readFrom(object)).blobs.keys()) held.add(reached);
  return [...held].toSorted();
}

// why: the order rows are read in is no part of what a queryable gives, so what is read is put in one here.
const sortedLinksOf = (rows: Iterable<RowReference>) => linksOf(rows).toSorted();

const rowsInOrder = <S extends SchemaObject, N extends keyof DataOf<S> & string>(
  queryable: Queryable,
  snapshot: Snapshot,
  rows: RowQuery<S>,
  ...by: readonly OrderingField<N>[]
) => new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(rows.orderedBy(...by));

type Rank = number | string | boolean | undefined;

type FieldHeld = Field & { readonly optional?: never };

type ValueHeld = DataWithTargetsOf<SchemaObject>[string];

function comparedRanks(one: Rank, other: Rank): number {
  if (one === other) return 0;
  if (one === undefined || other === undefined) return one === undefined ? -1 : 1;
  return one < other ? -1 : 1;
}

function inOrder<T extends DataObject>(rows: readonly T[], ...ranksOf: readonly ((row: T) => Rank)[]): T[] {
  const compared = (one: T, other: T) =>
    ranksOf.map((rankOf) => comparedRanks(rankOf(one), rankOf(other))).find((difference) => difference !== 0) ?? 0;
  const sorted = rows.toSorted(compared);
  for (const [at, row] of sorted.entries()) {
    const next = sorted[at + 1];
    if (next !== undefined && compared(row, next) === 0) throw new Error("two rows are equal in every rank");
  }
  return sorted;
}

export function describeRowsReadOf(queryableOn: (store: SqliteStore, functions?: FunctionTable) => Queryable): void {
  async function storeOfRootParcels() {
    const store = newStore();
    await hold(store, ...variedParcels, encodeObject(other, { at: 1 }));
    await holdUnderRoot(store, parcelOf({ at: 1 }));
    return { snapshot: await store.readHead(), queryable: queryableOn(store) };
  }

  describe("the objects of a schema among the blobs held", () => {
    it("are those that name the schema and fit it", async () => {
      const store = newStore();
      const misfit = await misfitOf(card, { at: "soon" });
      const linkingToNoObject = labelOf("none", utf8("none"));
      await hold(store, ...variedCards.slice(0, 3), encodeObject(other, { at: 1 }), misfit, linkingToNoObject);
      await hold(store, ...variedCards.slice(3));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);

      expect(linksOf(await readRows(queryable.readsOf(snapshot), cards)).toSorted()).toEqual(
        linksOf(variedCards).toSorted(),
      );
      expect(await queryable.readsOf(snapshot).bind(cards).readRootCount()).toBe(variedCards.length);
    });

    it("go in one order each time a snapshot is read, also where they hold the same under each field asked", async () => {
      const store = newStore();
      await hold(store, ...variedCards);
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);

      const orders = [
        [],
        [ascending("at")],
        [ascending("rank")],
        [ascending("isOpen")],
        [ascending("to"), ascending("rank")],
      ];
      for (const by of orders) {
        const order = linksOf(await rowsInOrder(queryable, snapshot, cards, ...by));
        expect(order.toSorted()).toEqual(sortedLinksOf(variedCards));
        expect(linksOf(await rowsInOrder(queryable, snapshot, cards, ...by))).toEqual(order);
        const parts: Link<unknown>[] = [];
        for (const start of [0, 2, 4]) {
          const part = cards.orderedBy(...by).rowsWithin("index", start, start + 2);
          parts.push(...linksOf(await new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(part)));
        }
        expect(parts).toEqual(order);
      }
    });

    it("hold a string with U+0000 in it as it was written, and are found by it", async () => {
      const store = newStore();
      const names = ["a\u0000b", "a", "a\u0000", "\u0000"];
      await hold(store, ...names.map((name) => cardOf({ name })));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);

      const rows = await readRows(queryable.readsOf(snapshot), cards);
      expect(rows.map(({ data }) => data.name).toSorted()).toEqual(names.toSorted());
      for (const row of rows) expect(row).toMatchObject({ bytes: (await store.get(row.link))?.bytes });
      const found = await readRows(queryable.readsOf(snapshot), cards.rowsWhere("name", "a\u0000"));
      expect(found.map(({ data }) => data.name)).toEqual(["a\u0000"]);
    });

    it("hold a string that starts with U+FEFF as it was written, apart from the one without it", async () => {
      const store = newStore();
      const names = ["draft", "\uFEFFdraft", "\uFEFF"];
      await hold(store, ...names.map((name) => cardOf({ name })));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);

      const rows = await readRows(queryable.readsOf(snapshot), cards);
      expect(rows.map(({ data }) => data.name).toSorted()).toEqual(names.toSorted());
      for (const row of rows) expect(row).toMatchObject({ bytes: (await store.get(row.link))?.bytes });

      const labels = cards.rowsTaking(schema("Label", { name: string() }), (taking) => [taking.field("name", "name")]);
      const taken = await readRows(queryable.readsOf(snapshot), labels);
      expect(taken.map(({ data }) => data.name).toSorted()).toEqual(names.toSorted());
      expect(new Set(linksOf(taken)).size).toBe(names.length);
      expect(await queryable.readsOf(snapshot).bind(labels).readRootCount()).toBe(names.length);
    });

    it("are each written to the bytes of the blob it came of", async () => {
      const store = newStore();
      await hold(store, ...variedCards);
      const rows = await readRows(queryableOn(store).readsOf(await store.readHead()), cards);
      expect(rows).toHaveLength(variedCards.length);
      for (const row of rows) expect(row).toMatchObject({ bytes: (await store.get(row.link))?.bytes });
    });

    it("are none before any blob is written", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      expect(await readRows(queryable.readsOf(await store.readHead()), cards)).toEqual([]);
      expect(
        await queryable
          .readsOf(await store.readHead())
          .bind(cards)
          .readRootCount(),
      ).toBe(0);
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const [first, second, third] = variedCards;
      await hold(store, first);
      const early = await store.readHead();
      await hold(store, second);
      const middle = await store.readHead();
      await hold(store, third);
      const late = await store.readHead();

      expect(sortedLinksOf(await readRows(queryable.readsOf(middle), cards))).toEqual(sortedLinksOf([first, second]));
      expect(sortedLinksOf(await readRows(queryable.readsOf(late), cards))).toEqual(
        sortedLinksOf([first, second, third]),
      );
      expect(linksOf(await readRows(queryable.readsOf(early), cards))).toEqual(linksOf([first]));
      expect(sortedLinksOf(await readRows(queryable.readsOf(middle), cards))).toEqual(sortedLinksOf([first, second]));
    });

    it("are those of the snapshot bound, also where they are read once more blobs are written", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const [first, second] = variedCards;
      await hold(store, first);
      const early = new QueryableSnapshot(queryable, await store.readHead());
      await hold(store, second);

      expect(linksOf(await readRows(early, cards))).toEqual(linksOf([first]));
      expect(await early.bind(cards).readRootCount()).toBe(1);
      expect(linksOf(await early.rowsInOrderOf(cards.orderedBy(ascending("at"))))).toEqual(linksOf([first]));
    });

    it("are counted as far as the snapshot read", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      await hold(store, ...variedCards.slice(0, 2), encodeObject(other, { at: 1 }));
      const early = await store.readHead();
      await hold(store, ...variedCards.slice(2));

      expect(
        await queryable
          .readsOf(await store.readHead())
          .bind(cards)
          .readRootCount(),
      ).toBe(variedCards.length);
      expect(await queryable.readsOf(early).bind(cards).readRootCount()).toBe(2);
    });

    it("go by the fields of a schema that was read of its bytes, which the types name none of, as by those of the schema it was read of", async () => {
      const store = newStore();
      await hold(store, ...variedCards);
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      const cardsOfSchemaRead = heldBlobs.rowsOf(new SchemaObject(card));

      const rows = await rowsInOrder(queryable, snapshot, cardsOfSchemaRead, ascending("at"), ascending("isOpen"));
      expect(rows.map(({ data }) => data.at).toSorted()).toEqual(variedCards.map(({ data }) => data.at).toSorted());
      expect(linksOf(rows)).toEqual(
        linksOf(await rowsInOrder(queryable, snapshot, cards, ascending("at"), ascending("isOpen"))),
      );
    });
  });

  describe("the parcels among the roots", () => {
    it("are each parcel given as a root, and none held only as an attachment", async () => {
      const store = newStore();
      await hold(store, ...variedParcels.slice(0, 3), encodeObject(other, { at: 1 }));
      await holdUnderRoot(store, parcelOf({ at: 1 }));
      await hold(store, ...variedParcels.slice(3));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);

      const orders = [[ascending("at")], [ascending("weight"), ascending("at")], [ascending("to"), ascending("at")]];
      for (const by of orders) {
        const order = linksOf(await rowsInOrder(queryable, snapshot, rootParcels, ...by));
        expect(order.toSorted()).toEqual(sortedLinksOf(variedParcels));
        const second = rootParcels.orderedBy(...by).rowsWithin("index", 1, 4);
        expect(linksOf(await new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(second))).toEqual(
          order.slice(1, 4),
        );
      }
      expect(await queryable.readsOf(snapshot).bind(rootParcels).readRootCount()).toBe(variedParcels.length);
    });

    it("are each written to the bytes of the blob it came of", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const bytesByLink = (rows: readonly DataObject[]) => inOrder(rows, ({ link }) => link).map(({ bytes }) => bytes);
      expect(bytesByLink(await readRows(queryable.readsOf(snapshot), rootParcels))).toEqual(bytesByLink(variedParcels));
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const [first, second] = variedParcels;
      await hold(store, first);
      await holdUnderRoot(store, second);
      const early = await store.readHead();
      await hold(store, second);
      const late = await store.readHead();

      expect(sortedLinksOf(await readRows(queryable.readsOf(late), rootParcels))).toEqual(
        sortedLinksOf([first, second]),
      );
      expect(await queryable.readsOf(late).bind(rootParcels).readRootCount()).toBe(2);
      expect(linksOf(await readRows(queryable.readsOf(early), rootParcels))).toEqual(linksOf([first]));
      expect(await queryable.readsOf(early).bind(rootParcels).readRootCount()).toBe(1);
    });
  });

  describe("the objects of a schema that rows link to", () => {
    it("are found by the links that rows taken of others hold", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const parcelsTaken = takenParcels.blobsLinkedAt("parcel").rowsOf(parcel);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), parcelsTaken))).toEqual(
        sortedLinksOf(variedParcels),
      );
    });

    it("are none of a schema that no object linked to names", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const strangers = takenParcels.blobsLinkedAt("to").rowsOf(parcel);
      expect(await readRows(queryable.readsOf(snapshot), strangers)).toEqual([]);
      expect(await queryable.readsOf(snapshot).bind(strangers).readRootCount()).toBe(0);
    });
  });

  describe("the blobs held or linked to under a field", () => {
    const heldLinksOf = async (written: readonly TaggedObject[]) =>
      (await sortedLinksOfClosures(written)).map((link) => linkRowOf({ link }));

    it("give one row of Link per held blob", async () => {
      const store = newStore();
      const sent = parcelOf({ at: 1 });
      await hold(store, sent);
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      const [rows, linkRows] = [
        await readRows(queryable.readsOf(snapshot), heldBlobs.linkRows()),
        await heldLinksOf([sent]),
      ];
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(linkRows));
      expect(rows.map(({ data }) => data.link.link).toSorted()).toEqual(await sortedLinksOfClosures([sent]));
      expect(await queryable.readsOf(snapshot).bind(heldBlobs).readRootCount()).toBe(linkRows.length);
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const [first, second] = [parcelOf({ at: 1 }), parcelOf({ at: 2 })];
      await hold(store, first);
      const early = await store.readHead();
      await hold(store, second);
      const late = await store.readHead();

      expect(sortedLinksOf(await readRows(queryable.readsOf(late), heldBlobs.linkRows()))).toEqual(
        sortedLinksOf(await heldLinksOf([first, second])),
      );
      expect(sortedLinksOf(await readRows(queryable.readsOf(early), heldBlobs.linkRows()))).toEqual(
        sortedLinksOf(await heldLinksOf([first])),
      );
      expect(await queryable.readsOf(early).bind(heldBlobs).readRootCount()).toBe((await heldLinksOf([first])).length);
    });

    it("are the blobs at each link that rows hold under the field, one where two rows hold the same", async () => {
      const store = newStore();
      await hold(store, parcelOf({ at: 1 }), parcelOf({ at: 2 }), parcelOf({ at: 3, to: there }));
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      const destinationBlobs = parcels.blobsLinkedAt("to");
      expect(membersTold(destinationBlobs)).toBe("blobs");
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), destinationBlobs.linkRows()))).toEqual(
        sortedLinksOf([linkRowOf(toHere), linkRowOf(toThere)]),
      );
      expect(await queryable.readsOf(snapshot).bind(destinationBlobs).readRootCount()).toBe(2);
    });

    it("are read at as any blobs are, also where they were compared or put together first", async () => {
      const store = newStore();
      const [sent, kept] = [parcelOf({ at: 1 }), parcelOf({ at: 2 })];
      await hold(store, sent, kept, receiptOf(sent, 10));
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      const keptBlobs = heldBlobs.linkRows().rowsWhere("link", kept.link).blobsLinkedAt("link");
      const receivedAndKept = receipts.blobsLinkedAt("parcel").union(keptBlobs);

      expect(linksOf(await readRows(queryable.readsOf(snapshot), keptBlobs.rowsOf(parcel)))).toEqual([kept.link]);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), receivedAndKept.rowsOf(parcel)))).toEqual(
        sortedLinksOf([sent, kept]),
      );
      expect(await queryable.readsOf(snapshot).bind(receivedAndKept).readRootCount()).toBe(2);
      expect(await queryable.readsOf(snapshot).bind(receivedAndKept.rowsOf(receipt)).readRootCount()).toBe(0);
    });

    it("are put together with rows that the query tells there, in either order, as blobs", async () => {
      const store = newStore();
      const [first, second, third] = [parcelOf({ at: 1 }), parcelOf({ at: 2 }), parcelOf({ at: 3 })];
      await hold(store, first, second, third, receiptOf(first, 10), receiptOf(third, 11));
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      const received = receipts.blobsLinkedAt("parcel");
      const latest = parcels.orderedBy(descending("at")).rowsWithin("index", 0, 2).blobsLinkedAt("row");

      for (const links of [received.union(latest), latest.union(received)]) {
        expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), links.rowsOf(parcel)))).toEqual(
          sortedLinksOf([first, second, third]),
        );
        expect(await queryable.readsOf(snapshot).bind(links).readRootCount()).toBe(3);
      }
    });

    it("are the blobs and not rows of their links, so rows joined at a link to one of them are joined to it", async () => {
      const store = newStore();
      const sent = parcelOf({ at: 1 });
      const sentReceipt = receiptOf(sent, 10);
      await hold(store, sent, sentReceipt);
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      expect(linksOf(await readRows(queryable.readsOf(snapshot), receipts.rowsJoinedAt("parcel", heldBlobs)))).toEqual([
        joinedRowOf(sentReceipt, sent).link,
      ]);
      expect(
        await queryable
          .readsOf(snapshot)
          .bind(receipts.rowsJoinedAt("parcel", parcels.blobsLinkedAt("to")))
          .readRootCount(),
      ).toBe(0);
      expect(
        await queryable
          .readsOf(snapshot)
          .bind(receipts.rowsJoinedAt("parcel", heldBlobs.rowsOf(parcel)))
          .readRootCount(),
      ).toBe(1);
    });
  });

  describe("the roots of the store", () => {
    const pointer = schema("Pointer", { at: integer(), to: link() });
    const pointers = heldBlobs.rowsOf(pointer);
    const inner = encodeObject(pointer, { at: 2, to: utf8("plain") });
    const outer = encodeObject(pointer, { at: 1, to: inner });
    const last = encodeObject(pointer, { at: 3, to: inner });
    const [rootsUpToOuter, rootsUpToInner, rootsUpToLast] = [[outer], [outer, inner], [outer, inner, last]];
    const batchesAndRootsHeldAfter: readonly (readonly [Batch, readonly TaggedObject[]])[] = [
      [{ roots: [outer], at: 0 }, rootsUpToOuter],
      [{ roots: [inner], at: 0 }, rootsUpToInner],
      [{ roots: [inner], at: 0 }, rootsUpToInner],
      [{ roots: [last], at: 0 }, rootsUpToLast],
      [{ roots: [last], at: 0 }, rootsUpToLast],
    ];

    async function readsOfRoots(queryable: Queryable, rootsHeld: readonly TaggedObject[]) {
      const snapshot = await queryable.store.snapshotNamed(computeCollectionName(linksOf(rootsHeld)));
      assert.exists(snapshot);
      return queryable.readsOf(snapshot);
    }

    const memberLinksOf = async (reads: InputReads, members: Query) =>
      (await readRows(reads, members.linkRows())).map(({ data }) => data.link.link).toSorted();

    async function expectRootsRead(queryable: Queryable, rootsHeld: readonly TaggedObject[]) {
      const reads = await readsOfRoots(queryable, rootsHeld);
      const [rootLinks, heldLinks] = [sortedLinksOf(rootsHeld), await sortedLinksOfClosures(rootsHeld)];
      const rootsRead = await reads.bind(roots).readRoots();

      expect(sortedLinksOf(rootsRead)).toEqual(rootLinks);
      expect(await memberLinksOf(reads, roots)).toEqual(rootLinks);
      expect(await reads.bind(roots).readRootCount()).toBe(rootLinks.length);
      expect(sortedLinksOf(await reads.bind(roots).readBlobs())).toEqual(heldLinks);
      expect(await memberLinksOf(reads, heldBlobs)).toEqual(heldLinks);
      expect(await reads.bind(heldBlobs).readRootCount()).toBe(heldLinks.length);
      for (const root of rootsRead)
        expect(await sortedLinksOfClosures([root])).toEqual(
          await sortedLinksOfClosures(rootsHeld.filter(({ link }) => link === root.link)),
        );
    }

    async function storeOfBatches() {
      const store = newStore();
      for (const [batch] of batchesAndRootsHeldAfter) await store.commit(batch);
      return { store, queryable: queryableOn(store) };
    }

    it("are each root of the snapshot read, as each is read while roots are added, and an object held before is one once a batch makes it a root", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      for (const [batch, rootsHeld] of batchesAndRootsHeldAfter) {
        await store.commit(batch);
        await expectRootsRead(queryable, rootsHeld);
      }

      await expectRootsRead(queryable, rootsUpToOuter);
    });

    it("are the same where the snapshots are first read once all the roots are added, the latest ahead of the others", async () => {
      const { queryable } = await storeOfBatches();
      for (const rootsHeld of [rootsUpToLast, rootsUpToOuter, rootsUpToInner])
        await expectRootsRead(queryable, rootsHeld);
    });

    it("are joined to at a link once a batch makes the object there a root, though its closure was joined to before", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const toRoots = pointers.rowsJoinedAt("to", roots);
      const atClosure = pointers.rowsWhere("at", 1).rowsJoinedAtClosureOf("to");
      const rowsJoinedAtClosure = (await sortedLinksOfClosures([inner])).map((link) => joinedRowOf(outer, { link }));

      await store.commit({ roots: [outer], at: 0 });
      const early = queryable.readsOf(await store.readHead());
      expect(await readRows(early, toRoots)).toEqual([]);
      expect(sortedLinksOf(await readRows(early, atClosure))).toEqual(sortedLinksOf(rowsJoinedAtClosure));

      await store.commit({ roots: [inner], at: 0 });
      const late = queryable.readsOf(await store.readHead());
      expect(linksOf(await readRows(late, toRoots))).toEqual([joinedRowOf(outer, inner).link]);
      expect(await late.bind(toRoots).readRootCount()).toBe(1);
      expect(sortedLinksOf(await readRows(late, atClosure))).toEqual(sortedLinksOf(rowsJoinedAtClosure));
      expect(await early.bind(toRoots).readRootCount()).toBe(0);
    });

    it("give the blobs held as their closures put together, and a joined row for each of them that a blob is in the closure of", async () => {
      const { queryable } = await storeOfBatches();
      const atClosures = roots.linkRows().rowsJoinedAtClosureOf("link");
      for (const rootsHeld of [rootsUpToOuter, rootsUpToInner, rootsUpToLast]) {
        const reads = await readsOfRoots(queryable, rootsHeld);
        let pairCount = 0;
        for (const root of rootsHeld) pairCount += (await sortedLinksOfClosures([root])).length;

        expect(await reads.bind(atClosures).readRootCount()).toBe(pairCount);
        expect(await memberLinksOf(reads, atClosures.blobsLinkedAt("right"))).toEqual(
          await sortedLinksOfClosures(rootsHeld),
        );
      }
    });

    it("give their links to rows of Link taken of their object rows, the same as the link rows of the roots give", async () => {
      const { store, queryable } = await storeOfBatches();
      const reads = queryable.readsOf(await store.readHead());
      const linksTaken = roots
        .objectRows()
        .rowsTaking(roots.linkRows().rowSchema, (taking) => [taking.field("link", "object")]);
      expect((await readRows(reads, linksTaken)).map(({ data }) => data.link.link).toSorted()).toEqual(
        await memberLinksOf(reads, roots),
      );
    });

    it("do not give their blobs once the store has lost a root or the plain blob that they lead to", async () => {
      for (const lost of [outer, inner, utf8("plain")]) {
        const { store, queryable } = await storeOfBatches();
        runOn(store.connection, sql`DELETE FROM blobs WHERE link = ${lost.link}`);
        await expect(
          queryable
            .readsOf(await store.readHead())
            .bind(roots)
            .readBlobs(),
        ).rejects.toMatchObject({
          name: "AbsentBlob",
          link: lost.link,
        });
      }
    });

    it("give the same of each query, whichever order they were added in and whether it was read in between", async () => {
      const latestAtEachLink = pointers
        .groupedBy("to")
        .rowsOfEachGroup((group) => group.orderedBy(descending("at")).rowsWithin("index", 0, 1));
      const queries: readonly Query[] = [
        roots,
        inputOf(blobType),
        roots.objectRows(),
        roots.rowsOf(pointer),
        heldBlobs,
        heldBlobs.blobRows(),
        pointers.rowsJoinedAt("to", roots),
        roots.linkRows().rowsJoinedAtClosureOf("link"),
        pointers.orderedBy(ascending("at")),
        latestAtEachLink,
      ];
      const readEach = async (reads: InputReads) => {
        const results: unknown[] = [];
        for (const query of queries) {
          const bound = reads.bind(query);
          results.push([
            sortedLinksOf(await bound.readRoots()),
            sortedLinksOf(await bound.readBlobs()),
            await bound.readRootCount(),
          ]);
        }
        return results;
      };
      const readOnceAdded = async (rootsInOrder: readonly TaggedObject[], isReadInBetween: boolean) => {
        const store = newStore();
        const queryable = queryableOn(store);
        for (const root of rootsInOrder) {
          await store.commit({ roots: [root], at: 0 });
          if (isReadInBetween) await readEach(queryable.readsOf(await store.readHead()));
        }
        return readEach(queryable.readsOf(await store.readHead()));
      };

      const expected = await readOnceAdded([outer, inner, last], false);
      for (const rootsInOrder of [
        [outer, inner, last],
        [last, inner, outer],
        [inner, last, outer],
      ])
        for (const isReadInBetween of [false, true])
          expect(await readOnceAdded(rootsInOrder, isReadInBetween)).toEqual(expected);
    });

    describe("a query of the roots that another query keeps of them", () => {
      const rootPointers = roots.rowsOf(pointer);
      const late = rootPointers.rowsWithin("at", 2, 4);

      it("gives what it would of a store that held those roots alone, of each snapshot, while the same query gives of all the roots what it did", async () => {
        const { queryable } = await storeOfBatches();
        for (const rootsHeld of [rootsUpToInner, rootsUpToLast]) {
          const reads = await readsOfRoots(queryable, rootsHeld);
          const readsOfLate = queryable.readsOf(reads.bind(late));
          const rootsKept = rootsHeld.filter((root) => root !== outer);
          expect(await memberLinksOf(readsOfLate, roots)).toEqual(sortedLinksOf(rootsKept));
          expect(await readsOfLate.bind(roots).readRootCount()).toBe(rootsKept.length);
          expect(await memberLinksOf(readsOfLate, heldBlobs)).toEqual(await sortedLinksOfClosures(rootsKept));
          expect(sortedLinksOf(await readRows(readsOfLate, pointers))).toEqual(sortedLinksOf(rootsKept));
          expect(sortedLinksOf(await readRows(reads, pointers))).toEqual(sortedLinksOf(rootsHeld));
        }
      });

      it("gives rows of each group within those of a grouping it tells apart, as it does of all the roots, though both group the same rows", async () => {
        const [one, other, later] = [
          parcelOf({ at: 1, note: "one" }),
          parcelOf({ at: 1, note: "other" }),
          parcelOf({ at: 2, note: "later" }),
        ];
        const store = newStore();
        await hold(store, one, other, later);
        const queryable = queryableOn(store);
        const reads = queryable.readsOf(await store.readHead());
        const readsOfEarly = queryable.readsOf(reads.bind(rootParcels.rowsWhere("at", 1)));
        const pairsOfEach = (left: typeof rootParcels, right: typeof rootParcels) =>
          left.groupedBy("note").rowsOfEachGroup((ofLeft) =>
            right
              .groupedBy("note")
              .rowsOfEachGroup((ofRight) => ofLeft.rowsJoinedWhere(ofRight, (sides) => [sides.same("at", "at")]))
              .rowsJoinedAt("left", ofLeft),
          );
        const pairs = pairsOfEach(rootParcels, roots.objects().rowsOf(parcel));
        const joinedToLeft = (joined: readonly ReturnType<typeof joinedRowOf>[]) =>
          sortedLinksOf(joined.map((pair) => joinedRowOf(pair, { link: pair.left })));
        const pairsOfEarly = [one, other].flatMap((left) => [one, other].map((right) => joinedRowOf(left, right)));

        expect(sortedLinksOf(await readRows(reads, pairs))).toEqual(
          joinedToLeft([...pairsOfEarly, joinedRowOf(later, later)]),
        );
        expect(sortedLinksOf(await readRows(readsOfEarly, pairs))).toEqual(joinedToLeft(pairsOfEarly));
        expect(await readsOfEarly.bind(pairs).readRootCount()).toBe(4);
        expect(sortedLinksOf(await readRows(readsOfEarly, pairsOfEach(rootParcels, rootParcels)))).toEqual(
          joinedToLeft([joinedRowOf(one, one), joinedRowOf(other, other)]),
        );
      });

      it("gives them to a query in turn, which reads those that both keep", async () => {
        const { store, queryable } = await storeOfBatches();
        const reads = queryable.readsOf(await store.readHead());
        const latest = rootPointers.rowsWhere("at", 3);
        const rootsOfBoth = async (first: typeof rootPointers, next: typeof rootPointers) =>
          memberLinksOf(queryable.readsOf(queryable.readsOf(reads.bind(first)).bind(next)), roots);
        expect(await rootsOfBoth(late, latest)).toEqual([last.link]);
        expect(await rootsOfBoth(latest, late)).toEqual([last.link]);
        expect(await rootsOfBoth(late, rootPointers.rowsWhere("at", 1))).toEqual([]);
      });
    });
  });

  describe("the arrivals of an input", () => {
    const [early, late] = [parcelOf({ at: 1 }), parcelOf({ at: 2, to: there })];
    const timesOf = (at: number, ...blobs: readonly Blob[]) => blobs.map(({ link }) => [link, at] as const);
    const timesOfEarly = timesOf(5, early, here, parcel, schemaRoot);
    const timesOfLate = timesOf(9, late, there);

    const timesReadOf = async (reads: InputReads, rows: RowQuery<typeof arrivals.rowSchema> = arrivals) =>
      new Map((await readRows(reads, rows)).map(({ data }) => [data.object.link, data.at]));

    async function storeOfBoth() {
      const store = newStore();
      await store.commit({ roots: [early], at: 5 });
      await store.commit({ roots: [late, early], at: 9 });
      return store;
    }

    it("are of each blob that a snapshot holds, one that is no object among them, at the time of the batch that first brought it in", async () => {
      const store = await storeOfBoth();
      const reads = queryableOn(store).readsOf(await store.readHead());
      expect(await timesReadOf(reads)).toEqual(new Map([...timesOfEarly, ...timesOfLate]));
      expect(await reads.bind(arrivals).readRootCount()).toBe(6);
    });

    it.for([
      ["read alone", arrivals],
      ["put together with some of them", arrivals.union(arrivals.rowsWithin("at", 0, 6))],
    ] as const)("are those of the snapshot read, as each is read while batches are committed, %s", async ([, rows]) => {
      const store = newStore();
      const queryable = queryableOn(store);
      await store.commit({ roots: [early], at: 5 });
      const before = await store.readHead();
      expect(await timesReadOf(queryable.readsOf(before), rows)).toEqual(new Map(timesOfEarly));
      await store.commit({ roots: [late, early], at: 9 });
      expect(await timesReadOf(queryable.readsOf(await store.readHead()), rows)).toEqual(
        new Map([...timesOfEarly, ...timesOfLate]),
      );
      expect(await timesReadOf(queryable.readsOf(before), rows)).toEqual(new Map(timesOfEarly));
    });

    it("are joined to rows by what the rows link to, and their time is taken beside the fields of those", async () => {
      const store = await storeOfBoth();
      const arrivalOfDestination = schema("Arrival Of Destination", { at: integer(), arrivedAt: unixMilliseconds() });
      const taken = rootParcels
        .rowsJoinedWhere(arrivals, (sides) => [sides.same("to", "object")])
        .rowsTaking(arrivalOfDestination, (taking) => [
          taking.fieldAt("at", "left", "at"),
          taking.fieldAt("arrivedAt", "right", "at"),
        ]);
      const rows = await readRows(queryableOn(store).readsOf(await store.readHead()), taken);
      expect(rows.map(({ data }) => data).toSorted((one, other) => one.at - other.at)).toEqual([
        { at: 1, arrivedAt: 5 },
        { at: 2, arrivedAt: 9 },
      ]);
    });

    it("are none of an input that tells no arrival", async () => {
      const input = inputTellingNoArrival(await readClosedCollection(new Collection<Blob>([early])));
      const reads = queryableOn(newStore()).readsOf(input);
      expect(await timesReadOf(reads)).toEqual(new Map());
      expect(await reads.bind(arrivals).readRootCount()).toBe(0);
    });

    it("stay none of an input that tells no arrival, once the store whose queryable reads it comes to hold the same roots", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const reads = queryable.readsOf(inputTellingNoArrival(await readClosedCollection(new Collection<Blob>([early]))));
      expect(await timesReadOf(reads)).toEqual(new Map());
      await store.commit({ roots: [early], at: 5 });
      expect(await timesReadOf(reads)).toEqual(new Map());
      expect(await reads.bind(arrivals).readRootCount()).toBe(0);
      expect(await timesReadOf(queryable.readsOf(await store.readHead()))).toEqual(new Map(timesOfEarly));
    });

    it("stay those of the store that gave a snapshot, for what a query gave of it, once the store whose queryable reads that comes to the same roots at other times", async () => {
      const store = await storeOfBoth();
      const given = queryableOn(store)
        .readsOf(await store.readHead())
        .bind(roots);
      const timesOfBoth = new Map([...timesOfEarly, ...timesOfLate]);
      const other = newStore();
      const queryableOfOther = queryableOn(other);
      const reads = queryableOfOther.readsOf(given);
      expect(await timesReadOf(reads)).toEqual(timesOfBoth);

      await other.commit({ roots: [late, early], at: 20 });
      expect(await other.readHead().then((head) => head.readName())).toBe(await given.readName());
      expect(await timesReadOf(reads)).toEqual(timesOfBoth);
      expect(await reads.bind(arrivals).readRootCount()).toBe(timesOfBoth.size);
      expect(await given.readArrivals()).toEqual(timesOfBoth);
      expect(await timesReadOf(queryableOfOther.readsOf(await other.readHead()))).toEqual(
        new Map(timesOf(20, early, here, parcel, schemaRoot, late, there)),
      );
    });

    it("are those that the input tells, for the blobs of what a query gave of it, read as an input by any queryable", async () => {
      const store = await storeOfBoth();
      const queryableOfStore = queryableOn(store);
      const reads = queryableOfStore.readsOf(await store.readHead());
      for (const queryable of [queryableOfStore, queryableOn(newStore())]) {
        expect(await timesReadOf(queryable.readsOf(reads.bind(roots)))).toEqual(
          new Map([...timesOfEarly, ...timesOfLate]),
        );
        expect(await timesReadOf(queryable.readsOf(reads.bind(rootParcels.rowsWhere("at", 1))))).toEqual(
          new Map(timesOfEarly),
        );
      }
    });

    it("are read as declared, of the object that declares them", async () => {
      const store = await storeOfBoth();
      const declared = await readQuery(arrivals.node.object);
      expect(declared.node.object.link).toBe(arrivals.node.object.link);
      const reads = queryableOn(store).readsOf(await store.readHead());
      expect(await reads.bind(declared).readRootCount()).toBe(6);
    });
  });

  describe("a query of a closed collection", () => {
    const parcelsGiven = inputOf(rowType(parcel));
    const functions = new FunctionTable([labelsOfParcel]);
    const readsOfObjects = async (...objects: readonly TaggedObject[]) =>
      queryableOn(newStore(), functions).readsOf(
        inputTellingNoArrival(await readClosedCollection(new Collection<Blob>(objects))),
      );

    it("gives rows of the objects given and of what they link to, where the store holds none of them", async () => {
      const outer = parcelOf({ at: 1, to: variedParcels[0] });
      const reads = await readsOfObjects(outer, variedParcels[1]);
      const closure = inputOf(blobType).closure();

      expect(sortedLinksOf(await readRows(reads, parcelsGiven))).toEqual(sortedLinksOf([outer, variedParcels[1]]));
      expect(linksOf(await readRows(reads, parcelsGiven.rowsWhere("at", 1)))).toEqual([outer.link]);
      expect(linksOf(await readRows(reads, parcelsGiven.blobsLinkedAt("to").rowsOf(parcel)))).toEqual([
        variedParcels[0].link,
      ]);
      expect(sortedLinksOf(await readRows(reads, closure.rowsOf(parcel)))).toEqual(
        sortedLinksOf([outer, variedParcels[0], variedParcels[1]]),
      );
      expect(sortedLinksOf(await reads.bind(closure).readRoots())).toEqual(
        await sortedLinksOfClosures([outer, variedParcels[1]]),
      );
      expect(sortedLinksOf(await reads.bind(parcelsGiven).readBlobs())).toEqual(
        await sortedLinksOfClosures([outer, variedParcels[1]]),
      );
    });

    it("gives the rows of a function of each object given, and none of what those link to", async () => {
      const reads = await readsOfObjects(parcelOf({ note: "outer", to: variedParcels[1] }));
      const rows = await readRows(reads, parcelsGiven.rowsOfFunction(labelsOfParcel));
      expect(rows.map(({ data }) => [data.note, data.to.link])).toEqual([["outer", variedParcels[1].link]]);
      const [row] = rows;
      assert.exists(row);
      expect((await row.readLinkedObject(row.data.to.link)).link).toBe(variedParcels[1].link);
    });

    it("gives no member where none is given", async () => {
      const reads = await readsOfObjects();
      expect(await reads.bind(parcelsGiven.orderedBy(ascending("at"))).readRootCount()).toBe(0);
      expect(await readRows(reads, inputOf(blobType).closure().blobRows())).toEqual([]);
    });

    it("reads the members given as each type that it takes them to be of", async () => {
      const reads = await readsOfObjects(variedParcels[0], variedParcels[1]);
      const pairs = parcelsGiven.rowsWhere("at", 5).linkRows().rowsJoinedAt("link", inputOf(blobType));
      expect(linksOf(await readRows(reads, pairs))).toEqual([
        joinedRowOf(encodeObject(linkSchema(), { link: variedParcels[1] }), variedParcels[1]).link,
      ]);
    });

    it("is refused as it is read, and not as it is bound, where a member is not of the type that it takes", async () => {
      const rows = (await readsOfObjects(variedParcels[0], encodeObject(other, { at: 1 }))).bind(parcelsGiven);
      await expect(rows.readRoots()).rejects.toThrow();
      await expect(rows.readRootCount()).rejects.toThrow();
    });

    it("is refused where a member links to another type than the one told of it, also where the query takes nothing but the link", async () => {
      const others = inputOf(rowType(other));
      const queryable = queryableOn(newStore(), functions);
      const given = await readClosedCollection(new Collection([encodeObject(other, { at: 1 })]));
      const ordered = queryable.readsOf(inputTellingNoArrival(given)).bind(others.orderedBy());
      const reads = queryable.readsOf(ordered);
      const linked = inputOf(parcelsGiven.orderedBy().memberType).collectionLinkedAt("row", parcelsGiven.memberType);
      for (const query of [linked, linked.linkRows(), linked.rowsOf(other), linked.rowsOf(parcel)]) {
        await expect(reads.bind<Query>(query).readRoots()).rejects.toThrow();
        await expect(reads.bind<Query>(query).readRootCount()).rejects.toThrow();
      }
      const linkedAsHeld = inputOf(others.orderedBy().memberType).collectionLinkedAt("row", others.memberType);
      expect(linksOf(await readRows(reads, linkedAsHeld))).toEqual(linksOf(await given.readRoots()));
    });

    it("is refused where a member is linked to in a set, and is of another type than the one told of it", async () => {
      const holder = schema("Holder", { of: set(link<DataObject<typeof parcel>>()) });
      const holders = inputOf(rowType(holder, (links) => [links.typeForField("of", parcelsGiven.memberType)]));
      const holding = (...held: readonly TaggedObject[]) =>
        new DataObject(
          encodeObject(schema("Holder", { of: set(link()) }), {
            of: setOf(held),
          }),
          holder,
        );
      const held = holding(variedParcels[0], variedParcels[1]);
      expect(linksOf(await readRows(await readsOfObjects(held), holders))).toEqual([held.link]);
      const reads = await readsOfObjects(holding(variedParcels[0], encodeObject(other, { at: 1 })));
      await expect(reads.bind(holders).readRoots()).rejects.toThrow();
      await expect(reads.bind(holders).readRootCount()).rejects.toThrow();
    });

    it("is refused where a member is not of the type that is told only among the rows of a group, and there is no group", async () => {
      const reads = await readsOfObjects(encodeObject(other, { at: 1 }));
      const ofNoGroup = inputOf(blobType)
        .rowsOf(parcel)
        .groupedBy("at")
        .rowsOfEachGroup((group) => group.rowsJoinedWhere(parcelsGiven, (sides) => [sides.same("at", "at")]));
      await expect(reads.bind(ofNoGroup).readRoots()).rejects.toThrow();
      await expect(reads.bind(ofNoGroup).readRootCount()).rejects.toThrow();
    });

    describe("whose links the caller reads", () => {
      const rootTellingReads = (root: TaggedObject) => {
        const linksRead: Link<unknown>[] = [];
        const scopeTellingReads = new Scope(async (link) => {
          linksRead.push(link);
          return root.scope.get(link);
        });
        return { root: new TaggedObject(root, scopeTellingReads), linksRead };
      };
      const labelsLinkingTo = (type: MemberType) =>
        inputOf(rowType(label, (links) => [links.typeForField("to", type)]));
      const labelsOfOthers = labelsLinkingTo(rowType(other));
      // why: the closed collection is read of the members through their scopes, so the links told start anew
      // once it is read, and are those that a query follows.
      const readsToldAnew = async (linksRead: Link<unknown>[], ...written: readonly TaggedObject[]) => {
        const reads = await readsOfObjects(...written);
        linksRead.length = 0;
        return reads;
      };

      it("follows none of the members after one that is refused", async () => {
        const { root, linksRead } = rootTellingReads(labelOf("next", encodeObject(other, { at: 1 })));
        const reads = await readsToldAnew(linksRead, labelOf("", variedParcels[0]), root);
        await expect(reads.bind(labelsOfOthers).readRoots()).rejects.toThrow();
        await expect(reads.bind(labelsOfOthers).readRootCount()).rejects.toThrow();
        expect(linksRead).toEqual([]);
        expect(await (await readsToldAnew(linksRead, root)).bind(labelsOfOthers).readRootCount()).toBe(1);
        expect(linksRead).not.toEqual([]);
      });

      it("reads a member as no other type after the one that it is refused as", async () => {
        const { root, linksRead } = rootTellingReads(labelOf("", variedParcels[0]));
        const pairs = labelsOfOthers.linkRows().rowsJoinedAt("link", labelsLinkingTo(rowType(parcel)));
        await expect((await readsToldAnew(linksRead, root)).bind(pairs).readRootCount()).rejects.toThrow();
        expect(linksRead).toEqual([variedParcels[0].link]);
      });
    });

    it("gives the rows of a function of rows that another function gave", async () => {
      const outer = parcelOf({ note: "outer", to: variedParcels[1] });
      const labelsOfLinked = parcelsGiven.rowsOfFunction(labelsOfParcel).blobsLinkedAt("to").rowsOf(parcel);
      const reads = await readsOfObjects(outer);
      const rows = await readRows(reads, labelsOfLinked.rowsOfFunction(labelsOfParcel));
      expect(linksOf(rows)).toEqual(
        linksOf(await readRows(await readsOfObjects(variedParcels[1]), parcelsGiven.rowsOfFunction(labelsOfParcel))),
      );
      expect(rows).toHaveLength(1);
    });

    it("gives of the roots of a snapshot what it gives of that snapshot, whether or not its store holds them", async () => {
      const store = newStore();
      await hold(store, ...variedParcels.slice(0, 3));
      await holdUnderRoot(store, ...variedParcels, encodeObject(other, { at: 1 }));
      const snapshot = await store.readHead();
      const madeOfRoots = inputTellingNoArrival(await readClosedCollection(await snapshot.readRoots()));
      await hold(store, parcelOf({ at: 8 }));
      const [queryable, queryableOfNone] = [queryableOn(store, functions), queryableOn(newStore(), functions)];
      const reads = queryable.readsOf(snapshot);
      const readsOfRoots = [queryable, queryableOfNone].flatMap((each) =>
        [snapshot, madeOfRoots, reads.bind(roots)].map((input) => each.readsOf(input)),
      );
      for (const query of [roots, heldBlobs, heldBlobs.blobRows(), heldObjects, rootParcels, labels]) {
        const ofSnapshot = reads.bind<Query>(query);
        for (const each of readsOfRoots) {
          const ofRoots = each.bind<Query>(query);
          expect(sortedLinksOf(await ofRoots.readRoots())).toEqual(sortedLinksOf(await ofSnapshot.readRoots()));
          expect(sortedLinksOf(await ofRoots.readBlobs())).toEqual(sortedLinksOf(await ofSnapshot.readBlobs()));
          expect(await ofRoots.readRootCount()).toBe(await ofSnapshot.readRootCount());
        }
      }
    });

    it("reads the roots of a snapshot as rows where each is one, and is refused as it is read where one is not", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      await hold(store, variedParcels[0], variedParcels[1]);
      const ofParcelsAlone = queryable.readsOf(await store.readHead());
      await hold(store, encodeObject(other, { at: 1 }));
      const ofBoth = queryable.readsOf(await store.readHead());
      const atFive = parcelsGiven.rowsWhere("at", 5);
      expect(linksOf(await readRows(ofParcelsAlone, atFive))).toEqual([variedParcels[1].link]);
      expect(await ofParcelsAlone.bind(inputOf(blobType).union(parcelsGiven)).readRootCount()).toBe(2);
      for (const query of [atFive, parcelsGiven.linkRows(), inputOf(blobType).union(parcelsGiven)]) {
        await expect(ofBoth.bind<Query>(query).readRoots()).rejects.toThrow();
        await expect(ofBoth.bind<Query>(query).readRootCount()).rejects.toThrow();
      }
    });
  });

  describe("a query bound to a snapshot", () => {
    it("gives as its roots the members of the query, each as the type of the query tells it, as its name that of those members, and as its blobs all that they reach", async () => {
      const store = newStore();
      const sent = parcelOf({ at: 1 });
      await hold(store, sent, parcelOf({ at: 2, to: there }));
      const reads = queryableOn(store).readsOf(await store.readHead());
      const atOne = parcels.rowsWhere("at", 1);
      const [rows, objects, blobs] = [reads.bind(atOne), reads.bind(atOne.objects()), reads.bind(atOne.closure())];
      expectTypeOf(rows).toEqualTypeOf<Bound<RowQuery<typeof parcel>>>();
      expectTypeOf(rows.readRoots).returns.resolves.toEqualTypeOf<Collection<DataObject<typeof parcel>>>();
      expectTypeOf(objects.readRoots).returns.resolves.toEqualTypeOf<Collection<TaggedObject>>();
      expectTypeOf(blobs.readRoots).returns.resolves.toEqualTypeOf<Collection<Blob>>();

      expect(rows.query).toBe(atOne);
      expect(Array.from(await rows.readRoots(), ({ data }) => data.at)).toEqual([1]);
      const [object] = await objects.readRoots();
      assert.instanceOf(object, TaggedObject);
      expect(object.link).toBe(sent.link);
      const reached = await sortedLinksOfClosures([sent]);
      for (const bound of [rows, objects, blobs]) {
        expect(sortedLinksOf(await bound.readBlobs())).toEqual(reached);
        expect((await bound.get(here.link))?.link).toBe(here.link);
        expect(await bound.get(there.link)).toBeUndefined();
      }
      expect(sortedLinksOf(await blobs.readRoots())).toEqual(reached);
      for (const bound of [rows, objects]) expect(await bound.readName()).toBe(computeCollectionName([sent.link]));
      expect(await blobs.readName()).toBe(computeCollectionName(reached));
      expect(await rows.readRootCount()).toBe(1);
      expect(await blobs.readRootCount()).toBe(reached.length);
    });
  });

  describe("the objects held, each beside its type", () => {
    it("are each blob held whose bytes hold a type, and none of the others, and a row of Held Object tells the type of each under `schema`", async () => {
      const store = newStore();
      const sent = parcelOf({ at: 1 });
      await hold(store, sent);
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      const rows = await readRows(queryable.readsOf(snapshot), heldObjects.objectRows());
      const noObjects: Link<unknown>[] = [here.link, schemaRoot.link];
      const objectLinks = (await sortedLinksOfClosures([sent])).filter((link) => !noObjects.includes(link));

      expect(rows.map(({ data }) => data.object.link).toSorted()).toEqual(objectLinks);
      expect(rows.find(({ data }) => data.object.link === sent.link)?.data.schema).toEqual(new LinkValue(parcel.link));
      expect(await queryable.readsOf(snapshot).bind(heldObjects).readRootCount()).toBe(objectLinks.length);
    });

    it("are those of the blobs that rows link to, where they are read of those", async () => {
      const store = newStore();
      const [sent, kept] = [parcelOf({ at: 1 }), parcelOf({ at: 2 })];
      await hold(store, sent, kept, receiptOf(sent, 10));
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      const objectsOf = (rows: readonly DataObject<typeof heldObjectSchema>[]) =>
        rows.map(({ data }) => [data.schema.link, data.object.link]);

      const parcelObjects = receipts.blobsLinkedAt("parcel").objects();
      expect(objectsOf(await readRows(queryable.readsOf(snapshot), parcelObjects.objectRows()))).toEqual([
        [parcel.link, sent.link],
      ]);
      expect(await queryable.readsOf(snapshot).bind(parcelObjects).readRootCount()).toBe(1);
      expect(await queryable.readsOf(snapshot).bind(parcels.blobsLinkedAt("to").objects()).readRootCount()).toBe(0);
    });

    it("are found by the schema they name, also one they do not fit", async () => {
      const store = newStore();
      const sent = parcelOf({ at: 1 });
      const misfit = await misfitOf(parcel, { at: "late" });
      await hold(store, sent, misfit);
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      const ofParcel = heldObjects.objectRows().rowsWhere("schema", parcel.link);

      expect(
        (await readRows(queryable.readsOf(snapshot), ofParcel)).map(({ data }) => data.object.link).toSorted(),
      ).toEqual([sent.link, misfit.link].toSorted());
      expect(linksOf(await readRows(queryable.readsOf(snapshot), parcels))).toEqual([sent.link]);
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const [first, second] = [parcelOf({ at: 1 }), parcelOf({ at: 2 })];
      await hold(store, first);
      const early = await store.readHead();
      await hold(store, second);
      const late = await store.readHead();
      const parcelsOf = async (snapshot: Snapshot) =>
        (await readRows(queryable.readsOf(snapshot), heldObjects.objectRows().rowsWhere("schema", parcel.link)))
          .map(({ data }) => data.object.link)
          .toSorted();

      expect(await parcelsOf(late)).toEqual([first.link, second.link].toSorted());
      expect(await parcelsOf(early)).toEqual([first.link]);
    });
  });

  describe("the blobs of a collection, each beside its size and its type", () => {
    it("are a row of Held Blob for each member, which holds its size and, under `schema`, the type of its bytes", async () => {
      const store = newStore();
      const sent = parcelOf({ at: 1 });
      await hold(store, sent);
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      const rows = await readRows(queryable.readsOf(snapshot), heldBlobs.blobRows());
      const rowOf = (blob: Blob) => rows.find(({ data }) => data.blob.link === blob.link)?.data;

      expect(rows.map(({ data }) => data.blob.link).toSorted()).toEqual(await sortedLinksOfClosures([sent]));
      expect(rowOf(sent)).toEqual({
        blob: new LinkValue(sent.link),
        size: sent.bytes.length,
        schema: new LinkValue(parcel.link),
      });
      expect(rowOf(here)).toEqual({ blob: toHere, size: here.bytes.length });
    });

    it("are those of the blobs that rows link to, where they are read of those", async () => {
      const store = newStore();
      await hold(store, parcelOf({ at: 1 }), parcelOf({ at: 2 }));
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      const rows = await readRows(queryable.readsOf(snapshot), parcels.blobsLinkedAt("to").blobRows());

      expect(rows.map(({ data }) => data)).toEqual([{ blob: toHere, size: here.bytes.length }]);
    });
  });

  describe("the input of a query, read as blobs and as objects", () => {
    const inputs = [inputOf(blobType), inputOf(objectType)];

    async function readsOfOneRoot() {
      const store = newStore();
      const sent = parcelOf({ at: 1 });
      await hold(store, sent);
      return { reads: queryableOn(store).readsOf(await store.readHead()), sent };
    }

    it("is the roots of the store, each read with its closure", async () => {
      const { reads, sent } = await readsOfOneRoot();
      for (const input of inputs) {
        const [linkRow, ...others] = await readRows(reads, input.linkRows());
        assert.exists(linkRow);
        expect(others).toEqual([]);
        expect(linkRow.data.link.link).toBe(sent.link);
        expect(await sortedLinksOfClosures([linkRow])).toEqual(
          [linkRow.link, linkSchema().link, ...(await sortedLinksOfClosures([sent]))].toSorted(),
        );
      }
    });

    it("is joined at what each root links to, and at its closure", async () => {
      const { reads, sent } = await readsOfOneRoot();
      for (const input of inputs) {
        const linkRows = input.linkRows();
        const [linked, reached] = [
          await readRows(reads, linkRows.rowsJoinedAtLinksOf("link")),
          await readRows(reads, linkRows.rowsJoinedAtClosureOf("link")),
        ];
        expect(linked.map(({ data }) => data.right.link).toSorted()).toEqual([parcel.link, here.link].toSorted());
        expect(reached.map(({ data }) => data.right.link).toSorted()).toEqual(await sortedLinksOfClosures([sent]));
      }
    });
  });

  describe("the closure of a collection", () => {
    const [sent, kept] = [parcelOf({ at: 1 }), parcelOf({ at: 2, to: there })];
    const onward = parcelOf({ at: 3, to: sent });
    const receiptOfSent = receiptOf(sent, 10);

    const sortedLinksOfMembers = async (reads: InputReads, query: Query) =>
      (await readRows(reads, query.linkRows())).map(({ data }) => data.link.link).toSorted();

    async function readsOfReceipt() {
      const store = newStore();
      await hold(store, receiptOfSent, kept);
      return queryableOn(store).readsOf(await store.readHead());
    }

    it("holds each member with all that it reaches, a member that is no object alone, and is its own closure", async () => {
      const reads = await readsOfReceipt();
      const reached = await sortedLinksOfClosures([receiptOfSent]);
      expect(await sortedLinksOfMembers(reads, receipts.closure())).toEqual(reached);
      expect(await reads.bind(receipts.closure()).readRootCount()).toBe(reached.length);
      expect(await sortedLinksOfMembers(reads, receipts.closure().closure())).toEqual(reached);
      expect(await sortedLinksOfMembers(reads, parcels.blobsLinkedAt("to").closure())).toEqual(
        [here.link, there.link].toSorted(),
      );
      expect(await reads.bind(heldBlobs.rowsOf(other).closure()).readRootCount()).toBe(0);
    });

    it("is, of the roots however they are read, the blobs that the snapshot holds, of an earlier one as of the head", async () => {
      const store = newStore();
      await hold(store, receiptOfSent);
      const early = await store.readHead();
      await hold(store, kept);
      const queryable = queryableOn(store);
      const closuresOfRoots = [
        roots.linkRows().blobsLinkedAt("link").closure(),
        inputOf(blobType).closure(),
        roots.objects().closure(),
        heldBlobs.closure(),
        heldObjects.closure(),
      ];
      for (const snapshot of [await store.readHead(), early]) {
        const reads = queryable.readsOf(snapshot);
        const held = await sortedLinksOfMembers(reads, heldBlobs);
        expect(held).toEqual(await sortedLinksOfClosures(snapshot === early ? [receiptOfSent] : [receiptOfSent, kept]));
        for (const closure of closuresOfRoots) expect(await sortedLinksOfMembers(reads, closure)).toEqual(held);
      }
    });

    it("gives its members to what reads other blobs, so rows are read of it and joined at a link to it", async () => {
      const reads = await readsOfReceipt();
      expect(sortedLinksOf(await readRows(reads, receipts.closure().rowsOf(parcel)))).toEqual([sent.link]);
      expect(sortedLinksOf(await readRows(reads, receipts.rowsJoinedAt("parcel", rootParcels.closure())))).toEqual([]);
      expect(sortedLinksOf(await readRows(reads, receipts.rowsJoinedAt("parcel", receipts.closure())))).toEqual([
        joinedRowOf(receiptOfSent, sent).link,
      ]);
    });

    it("holds, of rows that a query makes, the rows, their schema, and all that they link to, and each is read with its closure", async () => {
      const store = newStore();
      await hold(store, sent);
      const early = await store.readHead();
      await hold(store, kept);
      const queryable = queryableOn(store);
      const takenOf = async (written: Parcel) =>
        encodeObject(takenParcel, { to: await written.readLinkedBlob(written.data.to.link), parcel: written });
      const closure = takenParcels.closure();
      for (const [snapshot, written] of [
        [early, [sent]],
        [await store.readHead(), [sent, kept]],
        [early, [sent]],
      ] as const) {
        const reads = queryable.readsOf(snapshot);
        const reached = await sortedLinksOfClosures(await Promise.all(written.map(takenOf)));
        expect(await sortedLinksOfMembers(reads, closure)).toEqual(reached);
        expect(await reads.bind(closure).readRootCount()).toBe(reached.length);
        for (const linkRow of await readRows(reads, closure.linkRows())) {
          const member = await linkRow.readLinkedBlob(linkRow.data.link.link);
          const closureOfMember =
            member instanceof TaggedObject ? await sortedLinksOfClosures([member]) : [member.link];
          expect([...(await Closure.readFrom(linkRow)).blobs.keys()].toSorted()).toEqual(
            [...new Set([linkRow.link, linkSchema().link, schemaRoot.link, ...closureOfMember])].toSorted(),
          );
        }
      }
    });

    it("is taken, within what is given of each group, of the rows of that group alone", async () => {
      const store = newStore();
      await hold(store, sent, kept, onward);
      const reads = queryableOn(store).readsOf(await store.readHead());
      const parcelsReachedOfEach = parcels
        .groupedBy("at")
        .rowsOfEachGroup((group) =>
          group.rowsJoinedWhere(group.closure().rowsOf(parcel), (sides) => [sides.same("note", "note")]),
        );
      expect(sortedLinksOf(await readRows(reads, parcelsReachedOfEach))).toEqual(
        sortedLinksOf([
          joinedRowOf(sent, sent),
          joinedRowOf(kept, kept),
          joinedRowOf(onward, onward),
          joinedRowOf(onward, sent),
        ]),
      );
    });
  });

  describe("the members given of each member", () => {
    async function readsOfLinked() {
      const store = newStore();
      const [first] = variedParcels;
      const held = parcelOf({ at: 1 });
      await hold(store, ...variedParcels, encodeObject(other, { at: 1 }));
      await holdUnderRoot(store, held);
      await hold(store, receiptOf(held, 2), receiptOf(first, 3), receiptOf(here, 4));
      return queryableOn(store).readsOf(await store.readHead());
    }

    const membersOf = async (reads: InputReads, members: Query) =>
      (await readRows(reads, members.linkRows())).map(({ data }) => data.link.link).toSorted();

    it("are, of a union, those given of each query put together", async () => {
      const reads = await readsOfLinked();
      const expectGivenOfUnion = async <C extends Query>(
        [one, other]: readonly [C, C],
        united: C,
        givenOf: (members: C) => Query,
      ) => {
        const [ofOne, ofOther] = [await membersOf(reads, givenOf(one)), await membersOf(reads, givenOf(other))];
        expect(ofOne.filter((link) => !ofOther.includes(link))).not.toHaveLength(0);
        expect(ofOther.filter((link) => !ofOne.includes(link))).not.toHaveLength(0);
        expect(await membersOf(reads, givenOf(united))).toEqual([...new Set([...ofOne, ...ofOther])].toSorted());
      };
      const linked = receipts.blobsLinkedAt("parcel");
      const linkedObjects = linked.objects();

      await expectGivenOfUnion([roots, linked], roots.union(linked), (members) => members.rowsOf(parcel));
      await expectGivenOfUnion([roots, linked], roots.union(linked), (members) => members.objects());
      await expectGivenOfUnion([roots, linkedObjects], roots.union(linkedObjects), (members) => members.objectRows());
    });

    it("are, as rows of a schema or as objects, among the members they are given of", async () => {
      const reads = await readsOfLinked();
      for (const members of [heldBlobs, roots, receipts.blobsLinkedAt("parcel")]) {
        const read = await membersOf(reads, members);
        for (const given of [members.rowsOf(parcel), members.objects()]) {
          const givenLinks = await membersOf(reads, given);
          expect(givenLinks).not.toHaveLength(0);
          expect(givenLinks.filter((link) => !read.includes(link))).toEqual([]);
        }
      }
    });

    it("are empty after rowsOf requests another schema and stay empty after objects()", async () => {
      const reads = await readsOfLinked();
      for (const rows of [receipts, heldBlobs.blobRows(), takenParcels]) {
        expect(await reads.bind(rows).readRootCount()).not.toBe(0);
        for (const given of [rows.rowsOf(parcel), rows.rowsOf(parcel).objects()]) {
          expect(await membersOf(reads, given)).toEqual([]);
          expect(await reads.bind(given).readRootCount()).toBe(0);
        }
      }
    });
  });

  describe("the rows a function gives of each blob", () => {
    const functions = new FunctionTable([labelsOfParcel]);

    it("are those it gives of each blob held, and a row given of two blobs is one", async () => {
      const store = newStore();
      await hold(store, ...variedParcels.filter(({ data }) => data.weight !== 0), encodeObject(other, { at: 1 }));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store, functions);

      const given = [labelOf("", there), labelOf("fragile", here), labelOf("", here)];
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), labels))).toEqual(sortedLinksOf(given));
      expect(await queryable.readsOf(snapshot).bind(labels).readRootCount()).toBe(given.length);
      expect(await queryable.readsOf(snapshot).bind(labels.rowsWhere("note", "")).readRootCount()).toBe(2);
    });

    it("are none of a blob it throws on, though it gave some before it threw, and those of the others are read", async () => {
      const store = newStore();
      const [weighed, ofNoWeight] = [parcelOf({ at: 1, weight: 3, note: "weighed" }), parcelOf({ at: 2, weight: 0 })];
      await hold(store, weighed, ofNoWeight);
      const snapshot = await store.readHead();
      const queryable = queryableOn(store, functions);

      expect(linksOf(await readRows(queryable.readsOf(snapshot), labels))).toEqual([labelOf("weighed", here).link]);
      expect(await queryable.readsOf(snapshot).bind(labels).readRootCount()).toBe(1);
    });

    it("are given of the objects read again at the links that ordered rows hold, as of those ordered", async () => {
      const store = newStore();
      await hold(store, parcelOf({ at: 1, note: "first" }), parcelOf({ at: 2, note: "second" }));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store, functions);

      const readAgain = parcels.orderedBy(ascending("at")).blobsLinkedAt("row").rowsOf(parcel);
      const given = readAgain.orderedBy(ascending("at")).blobsLinkedAt("row").rowsOfFunction(labelsOfParcel);
      const labelsGiven = [labelOf("first", here), labelOf("second", here)];
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), given))).toEqual(sortedLinksOf(labelsGiven));
    });

    it("are those of each root parcel, and of none held only as an attachment, where they are given of the roots", async () => {
      const store = newStore();
      await hold(store, parcelOf({ at: 1, note: "root" }));
      await holdUnderRoot(store, parcelOf({ at: 2, note: "held" }));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store, functions);

      const ofRoots = roots.rowsOfFunction(labelsOfParcel);
      expect(linksOf(await readRows(queryable.readsOf(snapshot), ofRoots))).toEqual([labelOf("root", here).link]);
      expect(await queryable.readsOf(snapshot).bind(ofRoots).readRootCount()).toBe(1);
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const store = newStore();
      const queryable = queryableOn(store, functions);
      await hold(store, parcelOf({ at: 1, note: "early" }));
      const early = await store.readHead();
      await hold(store, parcelOf({ at: 2, note: "late" }));
      const late = await store.readHead();

      const [ofEarly, ofLate] = [labelOf("early", here), labelOf("late", here)];
      expect(sortedLinksOf(await readRows(queryable.readsOf(late), labels))).toEqual(sortedLinksOf([ofEarly, ofLate]));
      expect(await queryable.readsOf(late).bind(labels).readRootCount()).toBe(2);
      expect(linksOf(await readRows(queryable.readsOf(early), labels))).toEqual([ofEarly.link]);
      expect(await queryable.readsOf(early).bind(labels).readRootCount()).toBe(1);
    });

    it("are given by the function the table holds under their name, whichever function they were declared of", async () => {
      const store = newStore();
      await hold(store, parcelOf({ at: 1, note: "held" }));
      const snapshot = await store.readHead();
      const ofTable = new NamedFunction(labelsOfParcel.name, "labels of the table", label, () => [
        { note: "of the table", to: here },
      ]);
      const queryable = queryableOn(store, new FunctionTable([ofTable]));

      expect(linksOf(await readRows(queryable.readsOf(snapshot), labels))).toEqual([
        labelOf("of the table", here).link,
      ]);
    });

    it("are read as rows taken of others are: put together with objects, taken the link of, and joined to", async () => {
      const store = newStore();
      const written = labelOf("fragile", here);
      const weighed = variedParcels.filter(({ data }) => data.weight !== 0);
      await hold(store, written, ...weighed);
      const snapshot = await store.readHead();
      const queryable = queryableOn(store, functions);
      const given = [labelOf("", there), labelOf("fragile", here), labelOf("", here)];

      const united = heldBlobs.rowsOf(label).union(labels);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), united))).toEqual(sortedLinksOf(given));
      const linkedLabel = schema("Linked Label", { label: link() });
      const links = await readRows(
        queryable.readsOf(snapshot),
        labels.rowsTaking(linkedLabel, (taking) => [taking.link("label")]),
      );
      expect(links.map(({ data }) => data.label.link).toSorted()).toEqual(sortedLinksOf(given));
      const read = await new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(labels.orderedBy(ascending("note")));
      expect(sortedLinksOf(read)).toEqual(sortedLinksOf(given));
      expect(
        await queryable
          .readsOf(snapshot)
          .bind(labels.orderedBy(ascending("note")).rowsJoinedAt("row", labels))
          .readRootCount(),
      ).toBe(3);
    });

    it("are refused where the table holds no function of their name that gives rows of their schema", async () => {
      const refusal = `rows of Label are given by the function named ${labelsOfParcel.name}, and the table of functions holds none`;
      const ofOtherRows = new NamedFunction(labelsOfParcel.name, "moments", moment, () => []);

      for (const functions of [undefined, new FunctionTable([ofOtherRows])]) {
        const store = newStore();
        await hold(store, parcelOf({ at: 1 }));
        const snapshot = await store.readHead();
        const queryable = queryableOn(store, functions);
        expect(() => queryable.readsOf(snapshot).bind(labels)).toThrow(refusal);
      }
    });

    it("are given of the link and the bytes of each object", async () => {
      const store = newStore();
      const written = [parcelOf({ at: 1 }), parcelOf({ at: 2 })];
      await hold(store, ...written);
      const snapshot = await store.readHead();
      const blobGiven = schema("Blob Given", { link: string(), bytes: bytes() });
      const blobsGiven = new NamedFunction(crypto.randomUUID(), "blobs given", blobGiven, ({ link, bytes }) => [
        { link, bytes },
      ]);
      const queryable = queryableOn(store, new FunctionTable([blobsGiven]));

      const given = written.map(({ link, bytes }) => encodeObject(blobGiven, { link, bytes }));
      const ofRoots = roots.rowsOfFunction(blobsGiven);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), ofRoots))).toEqual(sortedLinksOf(given));
    });

    it("are given an object that reads the blobs it links to", async () => {
      const store = newStore();
      await hold(store, parcelOf({ at: 1 }));
      const snapshot = await store.readHead();
      const readable = new NamedFunction(crypto.randomUUID(), "readable", label, async function* (object) {
        const to = await object.readLinkedBlob(new DataObject(object, parcel).data.to.link);
        yield { note: new TextDecoder().decode(to.bytes), to };
      });
      const queryable = queryableOn(store, new FunctionTable([readable]));

      const ofParcels = parcels.rowsOfFunction(readable);
      const read = new TextDecoder().decode(here.bytes);
      expect(linksOf(await readRows(queryable.readsOf(snapshot), ofParcels))).toEqual([labelOf(read, here).link]);
    });

    it("are none of an object where one of them links outside its closure", async () => {
      const store = newStore();
      await hold(store, parcelOf({ at: 1, note: "here" }), parcelOf({ at: 2, note: "there", to: there }));
      const snapshot = await store.readHead();
      const leading = new NamedFunction(crypto.randomUUID(), "leading", label, async function* (tagged) {
        const object = objectFitting(tagged, parcel);
        if (object === undefined) return;
        yield { note: object.data.note, to: await tagged.readLinkedBlob(object.data.to.link) };
        yield { note: object.data.note, to: there };
      });
      const queryable = queryableOn(store, new FunctionTable([leading]));

      const given = await readRows(queryable.readsOf(snapshot), heldBlobs.rowsOfFunction(leading));
      expect(linksOf(given)).toEqual([labelOf("there", there).link]);
    });
  });

  describe("what is given of rows that a query makes", () => {
    const noteOfDestination = new NamedFunction(crypto.randomUUID(), "notes", label, async function* (tagged) {
      const object = objectFitting(tagged, destination);
      if (object === undefined) return;
      const to = await tagged.readLinkedBlob(object.data.to.link);
      yield { note: new TextDecoder().decode(to.bytes), to };
    });
    const placeOfParcel = new NamedFunction(crypto.randomUUID(), "places", label, async function* (tagged) {
      const object = objectFitting(tagged, orderedRowSchema());
      if (object === undefined) return;
      const row = objectFitting(await object.readLinkedBlob(object.data.row.link), parcel);
      if (row !== undefined)
        yield { note: `${object.data.index} ${row.data.note}`, to: await row.readLinkedBlob(row.data.to.link) };
    });
    const functions = new FunctionTable([noteOfDestination, placeOfParcel]);

    async function readsOfParcels() {
      const store = newStore();
      await hold(store, ...variedParcels);
      return queryableOn(store, functions).readsOf(await store.readHead());
    }

    it("is, as rows of their schema, the rows themselves, whether they are read as objects or among their closure", async () => {
      const reads = await readsOfParcels();
      for (const members of [destinations.objects(), destinations.closure(), destinations.closure().objects()]) {
        const given = members.rowsOf(destination);
        expect(sortedLinksOf(await readRows(reads, given))).toEqual(sortedLinksOf(destinationsWritten));
        expect(await reads.bind(given).readRootCount()).toBe(destinationsWritten.length);
        expect(await reads.bind(members.rowsOf(parcel)).readRootCount()).toBe(0);
      }
    });

    it("is, as rows of each blob and of each object, given of every blob in their closure", async () => {
      const reads = await readsOfParcels();
      const reached = new Map<Link<unknown>, Blob>();
      for (const row of destinationsWritten)
        for (const blob of (await Closure.readFrom(row)).blobs.values()) reached.set(blob.link, blob);
      const objectsReached = [...reached.values()].filter((blob) => blob instanceof TaggedObject);

      const blobRows = await readRows(reads, destinations.closure().blobRows());
      expect(blobRows.map(({ data }) => data.blob.link).toSorted()).toEqual([...reached.keys()].toSorted());
      for (const { data } of blobRows) expect(data.size).toBe(reached.get(data.blob.link)?.bytes.length);
      const objectRows = await readRows(reads, destinations.closure().objects().objectRows());
      expect(objectRows.map(({ data }) => data.object.link).toSorted()).toEqual(sortedLinksOf(objectsReached));
      const ofDestinations = objectRows.filter(({ data }) => data.schema.link === destination.link);
      expect(ofDestinations.map(({ data }) => data.object.link).toSorted()).toEqual(sortedLinksOf(destinationsWritten));
    });

    it("is, of a function, what it gives of each row, which reads the blobs that it links to", async () => {
      const reads = await readsOfParcels();
      const given = [labelOf("here", here), labelOf("there", there)];
      for (const members of [destinations, destinations.objects(), destinations.closure()]) {
        const notes = members.rowsOfFunction(noteOfDestination);
        expect(sortedLinksOf(await readRows(reads, notes))).toEqual(sortedLinksOf(given));
        expect(await reads.bind(notes).readRootCount()).toBe(given.length);
      }
    });

    it("is given of the rows made at the snapshot read, also once those of a later one were read", async () => {
      const store = newStore();
      const queryable = queryableOn(store, functions);
      await hold(store, parcelOf({ at: 2, note: "early" }));
      const early = await store.readHead();
      await hold(store, parcelOf({ at: 1, note: "late" }));
      const late = await store.readHead();
      const places = parcels.orderedBy(ascending("at")).rowsOfFunction(placeOfParcel);

      const [ofEarly, ofLate] = [[labelOf("0 early", here)], [labelOf("0 late", here), labelOf("1 early", here)]];
      for (const [snapshot, given] of [
        [early, ofEarly],
        [late, ofLate],
        [early, ofEarly],
      ] as const) {
        expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), places))).toEqual(sortedLinksOf(given));
        expect(await queryable.readsOf(snapshot).bind(places).readRootCount()).toBe(given.length);
      }
    });

    it("is given, within each group, of the rows made of that group", async () => {
      const reads = await readsOfParcels();
      const firstPlaces = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) =>
          group.orderedBy(ascending("at")).rowsWithin("index", 0, 1).rowsOfFunction(placeOfParcel),
        );
      const given = [labelOf("0 fragile", here), labelOf("0 ", there)];
      expect(sortedLinksOf(await readRows(reads, firstPlaces))).toEqual(sortedLinksOf(given));
      expect(await reads.bind(firstPlaces).readRootCount()).toBe(given.length);
    });

    it("is given of the schema that the row of each object links to, whatever else was read of the snapshot before", async () => {
      const schemas = destinations.objectRows().blobsLinkedAt("schema");
      const [blobRows, objectRows] = [schemas.blobRows(), schemas.objects().objectRows()];
      const rowsOfClosure = destinations.closure().blobRows();

      async function expectSchemaGiven(reads: InputReads) {
        const blobRowsRead = await readRows(reads, blobRows);
        expect(blobRowsRead.map(({ data }) => [data.blob.link, data.size])).toEqual([
          [destination.link, destination.bytes.length],
        ]);
        const objectRowsRead = await readRows(reads, objectRows);
        expect(objectRowsRead.map(({ data }) => data.object.link)).toEqual([destination.link]);
        for (const row of [...blobRowsRead, ...objectRowsRead])
          expect((await Closure.readFrom(row)).blobs.has(destination.link)).toBe(true);
        expect(await reads.bind(blobRows).readRootCount()).toBe(1);
        expect(await reads.bind(objectRows).readRootCount()).toBe(1);
      }

      const readsOfSchemaFirst = await readsOfParcels();
      await expectSchemaGiven(readsOfSchemaFirst);
      await readRows(readsOfSchemaFirst, rowsOfClosure);
      await expectSchemaGiven(readsOfSchemaFirst);

      const readsOfClosureFirst = await readsOfParcels();
      await readRows(readsOfClosureFirst, rowsOfClosure);
      await expectSchemaGiven(readsOfClosureFirst);
    });

    it("is given of what the rows given of others give in turn", async () => {
      const reads = await readsOfParcels();
      const notes = destinations.rowsOfFunction(noteOfDestination);
      const given = [labelOf("here", here), labelOf("there", there)];
      const givenAgain = notes.linkRows().blobsLinkedAt("link").objects().rowsOf(label);
      expect(sortedLinksOf(await readRows(reads, givenAgain))).toEqual(sortedLinksOf(given));
      const linkRowsOfNotes = notes.linkRows().objects().rowsOf(linkSchema());
      expect(sortedLinksOf(await readRows(reads, linkRowsOfNotes))).toEqual(sortedLinksOf(given.map(linkRowOf)));
    });
  });

  describe("rows taken of others", () => {
    it("are the objects of their schema that hold fields of the objects read and the link of each", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const taken = await Promise.all(
        variedParcels.map(async (object) =>
          encodeObject(takenParcel, { to: await object.readLinkedBlob(object.data.to.link), parcel: object }),
        ),
      );

      const rows = await readRows(queryable.readsOf(snapshot), takenParcels);
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(taken));
      expect(rows.map(({ data }) => data.parcel.link).toSorted()).toEqual(linksOf(variedParcels).toSorted());
      expect(await queryable.readsOf(snapshot).bind(takenParcels).readRootCount()).toBe(variedParcels.length);
    });

    it("hold a row once however many rows give it", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const rows = await readRows(queryable.readsOf(snapshot), destinations);
      expect(rows.map(({ data }) => data.to.link).toSorted()).toEqual([toHere.link, toThere.link].toSorted());
      expect(await queryable.readsOf(snapshot).bind(destinations).readRootCount()).toBe(2);
    });

    it("are taken of rows that were taken themselves", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const reached = takenParcels.rowsTaking(destination, (taking) => [taking.field("to", "to")]);
      const rows = await readRows(queryable.readsOf(snapshot), reached);
      expect(rows.map(({ data }) => data.to.link).toSorted()).toEqual([toHere.link, toThere.link].toSorted());
    });

    it("hold under a field the link of the object read, or a link that the object holds", async () => {
      const store = newStore();
      const [sent, kept] = [parcelOf({ at: 1 }), parcelOf({ at: 2 })];
      const written = [sent, kept, encodeObject(receipt, { parcel: sent, at: 3 })];
      await hold(store, ...written);
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);

      const parcelsRead = parcels.rowsTaking(parcelOfReceipt, (taking) => [taking.link("parcel")]);
      const parcelsOfReceipts = heldBlobs
        .rowsOf(receipt)
        .rowsTaking(parcelOfReceipt, (taking) => [taking.field("parcel", "parcel")]);
      const linked = async (rows: typeof parcelsRead) =>
        sortedLinksOf(await readRows(queryable.readsOf(snapshot), rows.blobsLinkedAt("parcel").rowsOf(parcel)));
      expect(await linked(parcelsRead)).toEqual(sortedLinksOf([sent, kept]));
      expect(await linked(parcelsOfReceipts)).toEqual(linksOf([sent]));
    });

    it("leave out a field where the row each is taken of left it out, of the rows read and of what they link to", async () => {
      const store = newStore();
      const sent = variedParcels.map((written, at) => receiptOf(written, at));
      await hold(store, ...variedParcels, ...sent);
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);
      const weighed = schema("Weighed", { at: integer(), weight: optional(integer()) });
      const weights = variedParcels.map(({ data: { at, weight } }) =>
        encodeObject(weighed, weight === undefined ? { at } : { at, weight }),
      );

      const ofParcels = parcels.rowsTaking(weighed, (taking) => [
        taking.field("at", "at"),
        taking.field("weight", "weight"),
      ]);
      const ofReceipts = receipts
        .rowsJoinedAt("parcel", parcels)
        .rowsTaking(weighed, (taking) => [
          taking.fieldAt("at", "right", "at"),
          taking.fieldAt("weight", "right", "weight"),
        ]);
      for (const taken of [ofParcels, ofReceipts]) {
        const rows = await readRows(queryable.readsOf(snapshot), taken);
        expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(weights));
        expect(rows.filter(({ data }) => !("weight" in data)).map(({ data }) => data.at)).toEqual([7]);
      }
    });

    it("take a field that is named by a number as one named by its digits", async () => {
      const positions = schema("Positions", { at: integer(), 0: integer() });
      const store = newStore();
      await hold(store, parcelOf({ at: 4 }));
      const taken = parcels.rowsTaking(positions, (taking) => [taking.field("at", "at"), taking.field("0", "at")]);
      const rows = await readRows(queryableOn(store).readsOf(await store.readHead()), taken);
      expect(rows.map(({ data }) => data)).toEqual([{ at: 4, "0": 4 }]);
    });

    it("hold each field apart where two are named alike but for the case of letters outside ASCII", async () => {
      const accented = schema("Accented", { é: integer(), É: integer() });
      const store = newStore();
      const written = encodeObject(accented, { é: 1, É: 2 });
      await hold(store, written);
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);
      const held = heldBlobs.rowsOf(accented);
      const swapped = held.rowsTaking(accented, (taking) => [taking.field("é", "É"), taking.field("É", "é")]);

      expect(linksOf(await rowsInOrder(queryable, snapshot, held, ascending("É")))).toEqual([written.link]);
      expect(await queryable.readsOf(snapshot).bind(held.rowsWhere("É", 2)).readRootCount()).toBe(1);
      expect(await queryable.readsOf(snapshot).bind(held.rowsWhere("É", 1)).readRootCount()).toBe(0);
      expect((await readRows(queryable.readsOf(snapshot), swapped)).map(({ data }) => data)).toEqual([{ é: 2, É: 1 }]);
    });

    it("have the link of the object their fields are written to, which rows taken of them hold and are compared by", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const linkedDestination = schema("Linked Destination", { destination: link() });
      const links = destinations.rowsTaking(linkedDestination, (taking) => [taking.link("destination")]);

      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), destinations))).toEqual(
        sortedLinksOf(destinationsWritten),
      );
      const linksRead = await readRows(queryable.readsOf(snapshot), links);
      expect(linksRead.map(({ data }) => data.destination.link).toSorted()).toEqual(sortedLinksOf(destinationsWritten));
      const destinationThere = destinationOf(there).link;
      expect(
        await queryable.readsOf(snapshot).bind(links.rowsWhere("destination", destinationThere)).readRootCount(),
      ).toBe(1);
    });

    it("give the rows whose links they took, or copied, and the fields of those rows to what reads the rows linked to", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const linkedDestination = schema("Linked Destination", {
        destination: link<DataObject<typeof destination>>(),
      });
      const taken = destinations.rowsTaking(linkedDestination, (taking) => [taking.link("destination")]);
      const copied = destinations
        .orderedBy(ascending("to"))
        .rowsTaking(linkedDestination, (taking) => [taking.field("destination", "row")]);

      for (const links of [taken, copied]) {
        const read = await readRows(
          queryable.readsOf(snapshot),
          links.blobsLinkedAt("destination").rowsOf(destination),
        );
        expect(sortedLinksOf(read)).toEqual(sortedLinksOf(destinationsWritten));
        const fieldsRead = links.rowsTaking(destination, (taking) => [taking.fieldAt("to", "destination", "to")]);
        expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), fieldsRead))).toEqual(
          sortedLinksOf(destinationsWritten),
        );
      }
    });

    it("hold a field of their own apart from those of the rows they link to, also one named by a link, a dot and a field of the rows linked to, whichever is taken first", async () => {
      const store = newStore();
      const weighed = parcelOf({ at: 3, weight: 20 });
      await hold(store, weighed);
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);
      const summary = schema("Summary", { parcel: link<Parcel>(), "parcel.at": optional(integer()) });
      const written = encodeObject(summary, { parcel: weighed, "parcel.at": 20 });
      const linkFirst = parcels.rowsTaking(summary, (taking) => [
        taking.link("parcel"),
        taking.field("parcel.at", "weight"),
      ]);
      const fieldFirst = parcels.rowsTaking(summary, (taking) => [
        taking.field("parcel.at", "weight"),
        taking.link("parcel"),
      ]);

      for (const summaries of [linkFirst, fieldFirst, linkFirst.union(fieldFirst)]) {
        expect(linksOf(await readRows(queryable.readsOf(snapshot), summaries))).toEqual([written.link]);
        expect(await queryable.readsOf(snapshot).bind(summaries.rowsWhere("parcel.at", 20)).readRootCount()).toBe(1);
        const linked = await readRows(queryable.readsOf(snapshot), summaries.blobsLinkedAt("parcel").rowsOf(parcel));
        expect(linksOf(linked)).toEqual([weighed.link]);
        const moments = summaries.rowsTaking(moment, (taking) => [taking.fieldAt("at", "parcel", "at")]);
        expect((await readRows(queryable.readsOf(snapshot), moments)).map(({ data }) => data.at)).toEqual([3]);
      }
    });

    it("give apart the fields of the rows linked to under two links, where one link and a field of its rows are named as the other link and a field of its rows, joined by a dot", async () => {
      const store = newStore();
      await hold(store, parcelOf({ at: 1, weight: 10 }), parcelOf({ at: 2, weight: 20 }));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);
      const dotted = schema("Dotted", { at: integer(), "b.c": optional(integer()) });
      const plain = schema("Plain", { c: integer() });
      const pair = schema("Pair", {
        a: link<DataObject<typeof dotted>>(),
        "a.b": link<DataObject<typeof plain>>(),
      });
      const dotteds = parcels.rowsTaking(dotted, (taking) => [taking.field("at", "at"), taking.field("b.c", "weight")]);
      const plains = parcels.rowsTaking(plain, (taking) => [taking.field("c", "at")]);
      const pairs = dotteds
        .rowsJoinedWhere(plains, (sides) => [sides.same("at", "c")])
        .rowsTaking(pair, (taking) => [taking.field("a", "left"), taking.field("a.b", "right")]);
      const dottedWritten = [encodeObject(dotted, { at: 1, "b.c": 10 }), encodeObject(dotted, { at: 2, "b.c": 20 })];
      const plainWritten = [encodeObject(plain, { c: 1 }), encodeObject(plain, { c: 2 })];

      const ofDotted = await readRows(queryable.readsOf(snapshot), pairs.blobsLinkedAt("a").rowsOf(dotted));
      expect(sortedLinksOf(ofDotted)).toEqual(sortedLinksOf(dottedWritten));
      const ofPlain = await readRows(queryable.readsOf(snapshot), pairs.blobsLinkedAt("a.b").rowsOf(plain));
      expect(sortedLinksOf(ofPlain)).toEqual(sortedLinksOf(plainWritten));
      const fieldsRead = pairs.rowsTaking(plain, (taking) => [taking.fieldAt("c", "a.b", "c")]);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), fieldsRead))).toEqual(
        sortedLinksOf(plainWritten),
      );
    });
  });

  describe("rows where a field holds a value", () => {
    it("are those of the rows compared that hold it", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const linksIn = async (rows: typeof rootParcels) =>
        sortedLinksOf(await readRows(queryable.readsOf(snapshot), rows));
      const linksAmong = (isHeld: (data: Parcel["data"]) => boolean) =>
        sortedLinksOf(variedParcels.filter(({ data }) => isHeld(data)));

      expect(await linksIn(rootParcels.rowsWhere("to", toThere.link))).toEqual(
        linksAmong(({ to }) => to.link === toThere.link),
      );
      expect(await linksIn(rootParcels.rowsWhere("note", "Zoë"))).toEqual(linksAmong(({ note }) => note === "Zoë"));
      expect(await linksIn(rootParcels.rowsWhere("weight", 2))).toEqual(linksAmong(({ weight }) => weight === 2));
      expect(await linksIn(rootParcels.rowsWhere("to", toThere.link))).toHaveLength(2);
      expect(await linksIn(rootParcels.rowsWhere("at", 24))).toEqual([]);
      expect(await queryable.readsOf(snapshot).bind(rootParcels.rowsWhere("weight", 2)).readRootCount()).toBe(2);
    });

    it("are objects where the rows compared are, so the link of each is taken", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const takenThere = rootParcels
        .rowsWhere("to", toThere.link)
        .rowsTaking(takenParcel, (taking) => [taking.field("to", "to"), taking.link("parcel")]);
      const rows = await readRows(queryable.readsOf(snapshot), takenThere);
      expect(rows.map(({ data }) => data.parcel.link).toSorted()).toEqual(
        linksOf(variedParcels.filter(({ data }) => data.to.link === toThere.link)).toSorted(),
      );
    });

    it("are those of rows taken of others that hold it", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const rows = await readRows(queryable.readsOf(snapshot), destinations.rowsWhere("to", toThere.link));
      expect(rows.map(({ data }) => data.to.link)).toEqual([toThere.link]);
    });

    it("are those that hold the greatest or the least integer that an object holds", async () => {
      const store = newStore();
      const [greatest, least] = [parcelOf({ at: Number.MAX_SAFE_INTEGER }), parcelOf({ at: Number.MIN_SAFE_INTEGER })];
      await hold(store, greatest, least, parcelOf({ at: Number.MAX_SAFE_INTEGER - 1 }));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);
      const linksWhereAt = async (at: number) =>
        linksOf(await readRows(queryable.readsOf(snapshot), parcels.rowsWhere("at", at)));

      expect(await linksWhereAt(Number.MAX_SAFE_INTEGER)).toEqual([greatest.link]);
      expect(await linksWhereAt(Number.MIN_SAFE_INTEGER)).toEqual([least.link]);
    });
  });

  describe("a union of rows", () => {
    const stop = schema("Stop", { at: integer(), to: link() });
    const stopsOfParcels = parcels.rowsTaking(stop, (taking) => [taking.field("at", "at"), taking.field("to", "to")]);
    const stopsOfCards = cards.rowsTaking(stop, (taking) => [taking.field("to", "to"), taking.field("at", "at")]);

    it("holds each object of those put together once", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const [light, sentThere] = [rootParcels.rowsWhere("weight", 2), rootParcels.rowsWhere("to", toThere.link)];
      const united = variedParcels.filter(({ data }) => data.weight === 2 || data.to.link === toThere.link);

      const rows = await readRows(queryable.readsOf(snapshot), light.union(sentThere));
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(united));
      expect(rows).toHaveLength(3);
      expect(await queryable.readsOf(snapshot).bind(light.union(sentThere)).readRootCount()).toBe(3);
      expect(await queryable.readsOf(snapshot).bind(light.union(light, rootParcels)).readRootCount()).toBe(
        variedParcels.length,
      );
    });

    it("holds once a row that is taken of objects of two schemas, whatever order its fields were told in", async () => {
      const store = newStore();
      await hold(store, parcelOf({ at: 5 }), parcelOf({ at: 7, to: there }), cardOf({ at: 5 }), cardOf({ at: 9 }));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);
      const stops = stopsOfParcels.union(stopsOfCards);

      const united = [
        { at: 5, to: here },
        { at: 7, to: there },
        { at: 9, to: here },
      ];
      const rows = await readRows(queryable.readsOf(snapshot), stops);
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(united.map((data) => encodeObject(stop, data))));
      expect(await queryable.readsOf(snapshot).bind(stops).readRootCount()).toBe(3);
    });

    it("is read as other rows are: compared, taken of, and linked from", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const [light, sentThere] = [rootParcels.rowsWhere("weight", 2), rootParcels.rowsWhere("to", toThere.link)];
      const united = light.union(sentThere);
      const lightThere = variedParcels.filter(({ data }) => data.weight === 2 && data.to.link === toThere.link);

      expect(linksOf(await readRows(queryable.readsOf(snapshot), united.rowsWhere("at", 300)))).toEqual(
        linksOf(lightThere),
      );
      const reached = united.rowsTaking(destination, (taking) => [taking.field("to", "to")]);
      expect((await readRows(queryable.readsOf(snapshot), reached)).map(({ data }) => data.to.link).toSorted()).toEqual(
        [toHere.link, toThere.link].toSorted(),
      );
      const takenOfEach = takenParcels.rowsWhere("to", toHere.link).union(takenParcels.rowsWhere("to", toThere.link));
      const linked = await readRows(queryable.readsOf(snapshot), takenOfEach.blobsLinkedAt("parcel").rowsOf(parcel));
      expect(sortedLinksOf(linked)).toEqual(sortedLinksOf(variedParcels));
    });

    it("gives the rows that each of those put together links to, and their fields, to what reads the rows linked to", async () => {
      const store = newStore();
      await hold(store, parcelOf({ at: 5 }), parcelOf({ at: 7, to: there }), cardOf({ at: 5 }), cardOf({ at: 9 }));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);
      const ordered = stopsOfParcels.orderedBy(ascending("at")).union(stopsOfCards.orderedBy(ascending("to")));

      const united = [
        { at: 5, to: here },
        { at: 7, to: there },
        { at: 9, to: here },
      ].map((data) => encodeObject(stop, data));
      const read = await readRows(queryable.readsOf(snapshot), ordered.blobsLinkedAt("row").rowsOf(stop));
      expect(sortedLinksOf(read)).toEqual(sortedLinksOf(united));
      const fieldsRead = ordered.rowsTaking(stop, (taking) => [
        taking.fieldAt("at", "row", "at"),
        taking.fieldAt("to", "row", "to"),
      ]);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), fieldsRead))).toEqual(sortedLinksOf(united));
    });

    it("gives the objects linked to to what reads the rows linked to, where one of those put together took the links of objects and another took links that objects hold", async () => {
      const store = newStore();
      const [sent, kept] = [parcelOf({ at: 1, note: "sent" }), parcelOf({ at: 2, note: "kept" })];
      await hold(store, sent, kept, receiptOf(sent, 3));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store, new FunctionTable([labelsOfParcel]));
      const ofParcels = parcels.rowsWhere("at", 2).rowsTaking(parcelOfReceipt, (taking) => [taking.link("parcel")]);
      const ofReceipts = receipts.rowsTaking(parcelOfReceipt, (taking) => [taking.field("parcel", "parcel")]);
      const united = ofParcels.union(ofReceipts);

      const linked = united.blobsLinkedAt("parcel").rowsOf(parcel);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), linked))).toEqual(sortedLinksOf([sent, kept]));
      expect(await queryable.readsOf(snapshot).bind(linked).readRootCount()).toBe(2);
      const given = united.blobsLinkedAt("parcel").rowsOfFunction(labelsOfParcel);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), given))).toEqual(
        sortedLinksOf([labelOf("sent", here), labelOf("kept", here)]),
      );
    });

    it("holds once an object and a row taken of others that hold the same under each field of one schema", async () => {
      const store = newStore();
      const written = destinationOf(there);
      await hold(store, written, parcelOf({ at: 1 }), parcelOf({ at: 2, to: there }));
      const snapshot = await store.readHead();
      const queryable = queryableOn(store);
      const united = heldBlobs.rowsOf(destination).union(destinations);

      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), united))).toEqual(
        sortedLinksOf(destinationsWritten),
      );
      expect(await queryable.readsOf(snapshot).bind(united).readRootCount()).toBe(2);
    });
  });

  describe("rows joined at a link to others", () => {
    const [sent, kept, lost] = [parcelOf({ at: 1, note: "sent" }), parcelOf({ at: 2, to: there }), parcelOf({ at: 3 })];
    const [first, second, third] = [receiptOf(sent, 10), receiptOf(sent, 11), receiptOf(kept, 12)];
    const stray = receiptOf(here, 13);
    const joined = receipts.rowsJoinedAt("parcel", parcels);
    const joinedRows = [joinedRowOf(first, sent), joinedRowOf(second, sent), joinedRowOf(third, kept)];

    async function receiptStore() {
      const store = newStore();
      await hold(store, sent, lost, first, second, third, stray);
      return { store, snapshot: await store.readHead(), queryable: queryableOn(store) };
    }

    it("are a joined row for each row that links to one of the others, which holds the links of the two", async () => {
      const { snapshot, queryable } = await receiptStore();
      const rows = await readRows(queryable.readsOf(snapshot), joined);
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(joinedRows));
      expect(rows.map(({ data }) => data.right.link).toSorted()).toEqual(linksOf([sent, sent, kept]).toSorted());
      expect(await queryable.readsOf(snapshot).bind(joined).readRootCount()).toBe(3);
    });

    it("are those whose row on the right is among the rows joined to", async () => {
      const { snapshot, queryable } = await receiptStore();
      const toRoots = receipts.rowsJoinedAt("parcel", rootParcels);
      const toThoseThere = receipts.rowsJoinedAt("parcel", parcels.rowsWhere("to", toThere.link));
      const ofLate = receipts.rowsWhere("at", 11).rowsJoinedAt("parcel", parcels);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), toRoots))).toEqual(
        sortedLinksOf([joinedRowOf(first, sent), joinedRowOf(second, sent)]),
      );
      expect(linksOf(await readRows(queryable.readsOf(snapshot), toThoseThere))).toEqual([
        joinedRowOf(third, kept).link,
      ]);
      expect(linksOf(await readRows(queryable.readsOf(snapshot), ofLate))).toEqual([joinedRowOf(second, sent).link]);
    });

    it("give the fields of the row on either side to rows taken of them", async () => {
      const { snapshot, queryable } = await receiptStore();
      const delivery = schema("Delivery", { receivedAt: integer(), note: string(), parcel: link<Parcel>() });
      const deliveries = joined.rowsTaking(delivery, (taking) => [
        taking.fieldAt("receivedAt", "left", "at"),
        taking.fieldAt("note", "right", "note"),
        taking.field("parcel", "right"),
      ]);
      const rows = inOrder(await readRows(queryable.readsOf(snapshot), deliveries), ({ data }) => data.receivedAt);
      expect(rows.map(({ data }) => [data.receivedAt, data.note, data.parcel.link])).toEqual([
        [10, "sent", sent.link],
        [11, "sent", sent.link],
        [12, "", kept.link],
      ]);
    });

    it("are joined of rows taken of others, and again of what is taken of the joined rows", async () => {
      const { snapshot, queryable } = await receiptStore();
      const parcelsOfReceipts = receipts.rowsTaking(parcelOfReceipt, (taking) => [taking.field("parcel", "parcel")]);
      const ofTaken = parcelsOfReceipts.rowsJoinedAt("parcel", parcels);
      const reached = ofTaken.rowsTaking(takenParcel, (taking) => [
        taking.fieldAt("to", "right", "to"),
        taking.fieldAt("parcel", "left", "parcel"),
      ]);
      const reachedThere = reached.rowsJoinedAt("parcel", parcels.rowsWhere("at", 2));

      expect(await queryable.readsOf(snapshot).bind(ofTaken).readRootCount()).toBe(2);
      const rows = inOrder(await readRows(queryable.readsOf(snapshot), reached), ({ data }) => data.parcel.link);
      expect(rows.map(({ data }) => [data.to.link, data.parcel.link])).toEqual(
        [
          [toHere.link, sent.link],
          [toThere.link, kept.link],
        ].toSorted(([, one], [, another]) => comparedRanks(one, another)),
      );
      const twice = reachedThere.rowsTaking(destination, (taking) => [taking.fieldAt("to", "left", "to")]);
      expect((await readRows(queryable.readsOf(snapshot), twice)).map(({ data }) => data.to.link)).toEqual([
        toThere.link,
      ]);
    });

    it("are compared by the link of the row on a side, and give those links to what reads the rows linked to", async () => {
      const { snapshot, queryable } = await receiptStore();
      const ofSent = joined.rowsWhere("right", sent.link);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), ofSent))).toEqual(
        sortedLinksOf([joinedRowOf(first, sent), joinedRowOf(second, sent)]),
      );
      const moments = ofSent.rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "at")]);
      const momentsRead = inOrder(await readRows(queryable.readsOf(snapshot), moments), ({ data }) => data.at);
      expect(momentsRead.map(({ data }) => data.at)).toEqual([10, 11]);
      const received = await readRows(queryable.readsOf(snapshot), joined.blobsLinkedAt("right").rowsOf(parcel));
      expect(sortedLinksOf(received)).toEqual(sortedLinksOf([sent, kept]));
      expect(await queryable.readsOf(snapshot).bind(joined.rowsWhere("left", sent.link)).readRootCount()).toBe(0);
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const { store, snapshot, queryable } = await receiptStore();
      const fourth = receiptOf(lost, 14);
      await hold(store, fourth);
      const later = await store.readHead();
      expect(await queryable.readsOf(later).bind(joined).readRootCount()).toBe(4);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), joined))).toEqual(sortedLinksOf(joinedRows));
      expect(sortedLinksOf(await readRows(queryable.readsOf(later), joined))).toEqual(
        sortedLinksOf([...joinedRows, joinedRowOf(fourth, lost)]),
      );
    });

    it("are joined at a link that rows taken of others hold to rows taken of others, and give either to what reads the rows linked to", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const ordered = destinations.orderedBy(ascending("to"));
      const joinedToTaken = ordered.rowsJoinedAt("row", destinations);
      const orderedRows = await readRows(queryable.readsOf(snapshot), ordered);

      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), joinedToTaken))).toEqual(
        sortedLinksOf(orderedRows.map((row) => joinedRowOf(row, row.data.row))),
      );
      const reached = await readRows(
        queryable.readsOf(snapshot),
        joinedToTaken.blobsLinkedAt("right").rowsOf(destination),
      );
      expect(sortedLinksOf(reached)).toEqual(sortedLinksOf(destinationsWritten));
      const ofLeft = await readRows(
        queryable.readsOf(snapshot),
        joinedToTaken.blobsLinkedAt("left").rowsOf(orderedRowSchema()),
      );
      expect(sortedLinksOf(ofLeft)).toEqual(sortedLinksOf(orderedRows));
    });

    it("are joined to the objects read at the links that rows taken of them hold, and give those objects to what reads the rows linked to", async () => {
      const { snapshot, queryable } = await receiptStore();
      const parcelsTaken = parcels.rowsTaking(parcelOfReceipt, (taking) => [taking.link("parcel")]);
      const joinedToTaken = receipts.rowsJoinedAt("parcel", parcelsTaken.blobsLinkedAt("parcel").rowsOf(parcel));

      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), joinedToTaken))).toEqual(
        sortedLinksOf(joinedRows),
      );
      const received = await readRows(queryable.readsOf(snapshot), joinedToTaken.blobsLinkedAt("right").rowsOf(parcel));
      expect(sortedLinksOf(received)).toEqual(sortedLinksOf([sent, kept]));
    });
  });

  describe("rows joined where fields hold the same", () => {
    const [early, late, heavy, alone] = [
      parcelOf({ at: 1, note: "a" }),
      parcelOf({ at: 2, note: "b", to: there }),
      parcelOf({ at: 2, note: "c", weight: 7 }),
      parcelOf({ at: 9, note: "z" }),
    ];
    const [open, shut, ranked, far] = [
      cardOf({ at: 1, name: "a", isOpen: true }),
      cardOf({ at: 2, name: "b" }),
      cardOf({ at: 2, name: "x", rank: 7, to: there }),
      cardOf({ at: 8, name: "c", rank: 3, to: there }),
    ];
    const joined = parcels.rowsJoinedWhere(cards, (sides) => [sides.same("at", "at")]);
    const joinedRows = [
      joinedRowOf(early, open),
      joinedRowOf(late, shut),
      joinedRowOf(late, ranked),
      joinedRowOf(heavy, shut),
      joinedRowOf(heavy, ranked),
    ];

    async function storeOfBoth() {
      const store = newStore();
      await hold(store, early, late, heavy, alone, open, shut, ranked, far);
      return { store, snapshot: await store.readHead(), queryable: queryableOn(store) };
    }

    it("are a joined row for each row on the left with each on the right that holds the same, which holds the links of the two", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const rows = await readRows(queryable.readsOf(snapshot), joined);
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(joinedRows));
      expect(rows.map(({ data }) => data.right.link).toSorted()).toEqual(
        linksOf([open, shut, ranked, shut, ranked]).toSorted(),
      );
      expect(await queryable.readsOf(snapshot).bind(joined).readRootCount()).toBe(5);
    });

    it("are those of rows that hold the same under each two fields told", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const byBoth = parcels.rowsJoinedWhere(cards, (sides) => [sides.same("at", "at"), sides.same("note", "name")]);
      const byThree = parcels.rowsJoinedWhere(cards, (sides) => [
        sides.same("at", "at"),
        sides.same("note", "name"),
        sides.same("to", "to"),
      ]);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), byBoth))).toEqual(
        sortedLinksOf([joinedRowOf(early, open), joinedRowOf(late, shut)]),
      );
      expect(linksOf(await readRows(queryable.readsOf(snapshot), byThree))).toEqual([joinedRowOf(early, open).link]);
    });

    it("are joined by a link, a string, an integer and a boolean, and of rows with themselves", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const byLink = parcels
        .rowsWhere("at", 2)
        .rowsJoinedWhere(cards.rowsWhere("at", 2), (sides) => [sides.same("to", "to")]);
      const byString = parcels.rowsJoinedWhere(cards, (sides) => [sides.same("note", "name")]);
      const byBoolean = cards
        .rowsWhere("isOpen", true)
        .rowsJoinedWhere(cards, (sides) => [sides.same("isOpen", "isOpen")]);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), byLink))).toEqual(
        sortedLinksOf([joinedRowOf(late, ranked), joinedRowOf(heavy, shut)]),
      );
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), byString))).toEqual(
        sortedLinksOf([joinedRowOf(early, open), joinedRowOf(late, shut), joinedRowOf(heavy, far)]),
      );
      expect(linksOf(await readRows(queryable.readsOf(snapshot), byBoolean))).toEqual([joinedRowOf(open, open).link]);
    });

    it("are none of a row that holds nothing under a field joined, also where the other holds nothing there", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const byWeight = parcels.rowsJoinedWhere(cards, (sides) => [sides.same("weight", "rank")]);
      expect(linksOf(await readRows(queryable.readsOf(snapshot), byWeight))).toEqual([joinedRowOf(heavy, ranked).link]);
    });

    it("give the fields of the row on either side to rows taken of them", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const named = schema("Named Parcel", { note: string(), name: string(), card: link(), rank: optional(integer()) });
      const namedParcels = joined.rowsTaking(named, (taking) => [
        taking.fieldAt("note", "left", "note"),
        taking.fieldAt("name", "right", "name"),
        taking.field("card", "right"),
        taking.fieldAt("rank", "right", "rank"),
      ]);
      const rows = inOrder(
        await readRows(queryable.readsOf(snapshot), namedParcels),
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

    it("are joined of rows taken of others, and again of what is taken of the joined rows", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const named = schema("Name At", { to: link(), name: string() });
      const namesAt = destinations
        .rowsJoinedWhere(cards, (sides) => [sides.same("to", "to")])
        .rowsTaking(named, (taking) => [taking.fieldAt("to", "left", "to"), taking.fieldAt("name", "right", "name")]);
      const rows = inOrder(await readRows(queryable.readsOf(snapshot), namesAt), ({ data }) => data.name);
      expect(rows.map(({ data }) => [data.to.link, data.name])).toEqual([
        [toHere.link, "a"],
        [toHere.link, "b"],
        [toThere.link, "c"],
        [toThere.link, "x"],
      ]);

      const again = namesAt.rowsJoinedWhere(parcels, (sides) => [sides.same("name", "note")]);
      const notes = again.rowsTaking(moment, (taking) => [taking.fieldAt("at", "right", "at")]);
      const notesRead = inOrder(await readRows(queryable.readsOf(snapshot), notes), ({ data }) => data.at);
      expect(notesRead.map(({ data }) => data.at)).toEqual([1, 2]);
      expect(await queryable.readsOf(snapshot).bind(again).readRootCount()).toBe(3);
    });

    it("are compared by the link of the row on a side, and give those links to what reads the rows linked to", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const ofShut = joined.rowsWhere("right", shut.link);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), ofShut))).toEqual(
        sortedLinksOf([joinedRowOf(late, shut), joinedRowOf(heavy, shut)]),
      );
      const paired = await readRows(queryable.readsOf(snapshot), joined.blobsLinkedAt("left").rowsOf(parcel));
      expect(sortedLinksOf(paired)).toEqual(sortedLinksOf([early, late, heavy]));
    });

    it("join a row of a group to the rows of that group alone, and to rows that read none of it", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const withinEach = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) => group.rowsJoinedWhere(group, (sides) => [sides.same("at", "at")]));
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), withinEach))).toEqual(
        sortedLinksOf([early, late, heavy, alone].map((each) => joinedRowOf(each, each))),
      );
      expect(
        await queryable
          .readsOf(snapshot)
          .bind(parcels.rowsJoinedWhere(parcels, (sides) => [sides.same("at", "at")]))
          .readRootCount(),
      ).toBe(6);

      const ofEach = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) => group.rowsJoinedWhere(cards, (sides) => [sides.same("at", "at")]));
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), ofEach))).toEqual(sortedLinksOf(joinedRows));
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const { store, snapshot, queryable } = await storeOfBoth();
      const found = cardOf({ at: 9, name: "found" });
      await hold(store, found);
      const later = await store.readHead();
      expect(await queryable.readsOf(later).bind(joined).readRootCount()).toBe(6);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), joined))).toEqual(sortedLinksOf(joinedRows));
      expect(sortedLinksOf(await readRows(queryable.readsOf(later), joined))).toEqual(
        sortedLinksOf([...joinedRows, joinedRowOf(alone, found)]),
      );
    });

    it("are none where no two rows hold the same, or one side has no rows", async () => {
      const store = newStore();
      await hold(store, alone, far);
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      expect(await readRows(queryable.readsOf(snapshot), joined)).toEqual([]);
      expect(
        await queryable
          .readsOf(snapshot)
          .bind(receipts.rowsJoinedWhere(parcels, (sides) => [sides.same("at", "at")]))
          .readRootCount(),
      ).toBe(0);
    });

    it("are joined of rows taken of others on either side, and give them to what reads the rows linked to", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const joinedTaken = destinations.rowsJoinedWhere(destinations, (sides) => [sides.same("to", "to")]);

      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), joinedTaken))).toEqual(
        sortedLinksOf(destinationsWritten.map((row) => joinedRowOf(row, row))),
      );
      for (const side of ["left", "right"] as const) {
        const linked = await readRows(queryable.readsOf(snapshot), joinedTaken.blobsLinkedAt(side).rowsOf(destination));
        expect(sortedLinksOf(linked)).toEqual(sortedLinksOf(destinationsWritten));
      }
    });
  });

  describe("rows left joined where fields hold the same", () => {
    const [early, late, alone, weightless] = [
      parcelOf({ at: 1, note: "a", weight: 1 }),
      parcelOf({ at: 2, note: "b", weight: 2, to: there }),
      parcelOf({ at: 9, note: "z", weight: 9 }),
      parcelOf({ at: 2, note: "w" }),
    ];
    const [open, shut, ranked] = [
      cardOf({ at: 1, name: "a", rank: 1, isOpen: true }),
      cardOf({ at: 2, name: "b", rank: 5 }),
      cardOf({ at: 2, name: "x", to: there }),
    ];
    const joined = parcels.rowsLeftJoinedWhere(cards, (sides) => [sides.same("at", "at")]);
    const joinedRows = [
      leftJoinedRowOf(early, open),
      leftJoinedRowOf(late, shut),
      leftJoinedRowOf(late, ranked),
      leftJoinedRowOf(alone),
      leftJoinedRowOf(weightless, shut),
      leftJoinedRowOf(weightless, ranked),
    ];

    async function storeOfBoth() {
      const store = newStore();
      await hold(store, early, late, alone, weightless, open, shut, ranked);
      return { store, snapshot: await store.readHead(), queryable: queryableOn(store) };
    }

    it("are a left joined row for each row on the left with each on the right that holds the same, and one with no right where none does", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const rows = await readRows(queryable.readsOf(snapshot), joined);
      expect(sortedLinksOf(rows)).toEqual(sortedLinksOf(joinedRows));
      expect(rows.filter(({ data }) => data.right === undefined).map(({ data }) => data.left.link)).toEqual([
        alone.link,
      ]);
      expect(await queryable.readsOf(snapshot).bind(joined).readRootCount()).toBe(6);
    });

    it("are those of rows that hold the same under each two fields told, and have no right where the rows differ under one", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const byBoth = parcels.rowsLeftJoinedWhere(cards, (sides) => [sides.same("at", "at"), sides.same("to", "to")]);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), byBoth))).toEqual(
        sortedLinksOf([
          leftJoinedRowOf(early, open),
          leftJoinedRowOf(late, ranked),
          leftJoinedRowOf(alone),
          leftJoinedRowOf(weightless, shut),
        ]),
      );
    });

    it("have no right of a row on the left that holds nothing under a field joined, nor a right that holds nothing there", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const byWeight = parcels.rowsLeftJoinedWhere(cards, (sides) => [sides.same("weight", "rank")]);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), byWeight))).toEqual(
        sortedLinksOf([
          leftJoinedRowOf(early, open),
          leftJoinedRowOf(late),
          leftJoinedRowOf(alone),
          leftJoinedRowOf(weightless),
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
      const namedParcels = joined.rowsTaking(named, (taking) => [
        taking.fieldAt("note", "left", "note"),
        taking.fieldAt("name", "right", "name"),
        taking.field("card", "right"),
        taking.fieldAt("rank", "right", "rank"),
      ]);
      const rows = inOrder(
        await readRows(queryable.readsOf(snapshot), namedParcels),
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

    it("hold a row once that is taken of the joined rows of one row on the left, where the rows on its right give the same", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const met = schema("Met Parcel", { note: string(), metAt: optional(integer()) });
      const metParcels = joined.rowsTaking(met, (taking) => [
        taking.fieldAt("note", "left", "note"),
        taking.fieldAt("metAt", "right", "at"),
      ]);
      const rows = inOrder(await readRows(queryable.readsOf(snapshot), metParcels), ({ data }) => data.note);
      expect(rows.map(({ data }) => [data.note, data.metAt])).toEqual([
        ["a", 1],
        ["b", 2],
        ["w", 2],
        ["z", undefined],
      ]);
      expect(await queryable.readsOf(snapshot).bind(metParcels).readRootCount()).toBe(4);
      expect(await queryable.readsOf(snapshot).bind(metParcels.rowsWhere("metAt", 2)).readRootCount()).toBe(2);
    });

    it("are compared by the link of the row on a side, and joined again of what is taken of them", async () => {
      const { snapshot, queryable } = await storeOfBoth();
      const ofShut = joined.rowsWhere("right", shut.link);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), ofShut))).toEqual(
        sortedLinksOf([leftJoinedRowOf(late, shut), leftJoinedRowOf(weightless, shut)]),
      );
      const named = schema("Name Of Parcel", { note: string(), name: optional(string()) });
      const names = joined.rowsTaking(named, (taking) => [
        taking.fieldAt("note", "left", "note"),
        taking.fieldAt("name", "right", "name"),
      ]);
      const again = names.rowsLeftJoinedWhere(parcels, (sides) => [sides.same("name", "note")]);
      const notes = schema("Notes", { note: string(), at: optional(integer()) });
      const taken = again.rowsTaking(notes, (taking) => [
        taking.fieldAt("note", "left", "note"),
        taking.fieldAt("at", "right", "at"),
      ]);
      const rows = inOrder(
        await readRows(queryable.readsOf(snapshot), taken),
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
        .rowsOfEachGroup((group) =>
          group.rowsLeftJoinedWhere(group.rowsWhere("note", "w"), (sides) => [sides.same("at", "at")]),
        );
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), withinEach))).toEqual(
        sortedLinksOf([
          leftJoinedRowOf(early),
          leftJoinedRowOf(late),
          leftJoinedRowOf(alone),
          leftJoinedRowOf(weightless, weightless),
        ]),
      );

      const ofEach = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) => group.rowsLeftJoinedWhere(cards, (sides) => [sides.same("at", "at")]));
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), ofEach))).toEqual(sortedLinksOf(joinedRows));
    });

    it("are those of the snapshot read, where a left joined row has no right while no row of that snapshot holds the same", async () => {
      const { store, snapshot, queryable } = await storeOfBoth();
      const found = cardOf({ at: 9, name: "found" });
      await hold(store, found);
      const later = await store.readHead();
      const withFound = joinedRows.map((joinedRow) =>
        joinedRow.link === leftJoinedRowOf(alone).link ? leftJoinedRowOf(alone, found) : joinedRow,
      );
      expect(sortedLinksOf(await readRows(queryable.readsOf(later), joined))).toEqual(sortedLinksOf(withFound));
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), joined))).toEqual(sortedLinksOf(joinedRows));
      expect(await queryable.readsOf(later).bind(joined).readRootCount()).toBe(6);
    });

    it("are a left joined row with no right for each row on the left where there are no rows on the right, and none where there are none on the left", async () => {
      const store = newStore();
      await hold(store, early, alone);
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), joined))).toEqual(
        sortedLinksOf([leftJoinedRowOf(early), leftJoinedRowOf(alone)]),
      );
      const ofNone = cards.rowsLeftJoinedWhere(parcels, (sides) => [sides.same("at", "at")]);
      expect(await readRows(queryable.readsOf(snapshot), ofNone)).toEqual([]);
      expect(await queryable.readsOf(snapshot).bind(ofNone).readRootCount()).toBe(0);
    });

    it("have a right taken of others, which they are compared by", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const toThereAlone = destinations.rowsWhere("to", toThere.link);
      const leftJoined = rootParcels.rowsLeftJoinedWhere(toThereAlone, (sides) => [sides.same("to", "to")]);
      const sentThere = variedParcels.filter(({ data }) => data.to.link === toThere.link);
      const destinationThere = destinationOf(there).link;

      expect(
        await queryable.readsOf(snapshot).bind(leftJoined.rowsWhere("right", destinationThere)).readRootCount(),
      ).toBe(sentThere.length);
      expect(await queryable.readsOf(snapshot).bind(leftJoined.rowsLacking("right")).readRootCount()).toBe(
        variedParcels.length - sentThere.length,
      );
    });
  });

  describe("rows joined at the links and at the closure of what a link leads to", () => {
    const [sent, kept] = [parcelOf({ at: 1, note: "sent" }), parcelOf({ at: 2, to: there })];
    const [first, second] = [receiptOf(sent, 10), receiptOf(kept, 11)];
    const stray = receiptOf(here, 12);
    const onward = parcelOf({ at: 3, to: sent, note: "onward" });
    const third = receiptOf(onward, 14);
    const ofLinks = receipts.rowsJoinedAtLinksOf("parcel");
    const ofClosure = receipts.rowsJoinedAtClosureOf("parcel");
    const [toParcelSchema, hereBlob, thereBlob] = [{ link: parcel.link }, { link: here.link }, { link: there.link }];
    const rowsJoinedAtLinks = [
      joinedRowOf(first, toParcelSchema),
      joinedRowOf(first, hereBlob),
      joinedRowOf(second, toParcelSchema),
      joinedRowOf(second, thereBlob),
    ];

    async function receiptStore() {
      const store = newStore();
      await hold(store, sent, first, second, stray);
      return { store, snapshot: await store.readHead(), queryable: queryableOn(store) };
    }

    async function storeOfThree() {
      const { store, queryable } = await receiptStore();
      await hold(store, third);
      return { snapshot: await store.readHead(), queryable };
    }

    const rowsJoinedAtClosureOf = async (left: RowReference, linked: TaggedObject) =>
      [...(await Closure.readFrom(linked)).blobs.keys()].map((link) => joinedRowOf(left, { link }));

    it("are a joined row for each link that the blob linked to holds, its type among them, and none of a blob that is no object", async () => {
      const { snapshot, queryable } = await receiptStore();
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), ofLinks))).toEqual(
        sortedLinksOf(rowsJoinedAtLinks),
      );
      expect(await queryable.readsOf(snapshot).bind(ofLinks).readRootCount()).toBe(4);
    });

    it("are a joined row for each blob in the closure of the object linked to, itself among them, and none of a blob that is no object", async () => {
      const { snapshot, queryable } = await receiptStore();
      const joinedRows = [
        ...(await rowsJoinedAtClosureOf(first, sent)),
        ...(await rowsJoinedAtClosureOf(second, kept)),
      ];
      expect(await sortedLinksOfClosures([sent, kept])).toEqual(
        expect.arrayContaining([sent.link, parcel.link, schemaRoot.link, there.link]),
      );
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), ofClosure))).toEqual(sortedLinksOf(joinedRows));
      expect(await queryable.readsOf(snapshot).bind(ofClosure).readRootCount()).toBe(joinedRows.length);
    });

    it("are joined at their right to the rows that it links to, as other joined rows are", async () => {
      const { snapshot, queryable } = await storeOfThree();
      const leftsOf = async (blobs: Query) =>
        (await readRows(queryable.readsOf(snapshot), blobs.linkRows())).map(({ data }) => data.link.link).toSorted();
      expect(await leftsOf(ofLinks.rowsJoinedAt("right", parcels).blobsLinkedAt("left"))).toEqual([
        joinedRowOf(third, sent).link,
      ]);
      expect(await leftsOf(ofClosure.rowsJoinedAt("right", parcels).blobsLinkedAt("left"))).toEqual(
        sortedLinksOf([
          joinedRowOf(first, sent),
          joinedRowOf(second, kept),
          joinedRowOf(third, onward),
          joinedRowOf(third, sent),
        ]),
      );
      expect(await leftsOf(ofClosure.rowsJoinedAt("right", rootParcels).blobsLinkedAt("left"))).toEqual(
        sortedLinksOf([joinedRowOf(first, sent), joinedRowOf(third, sent)]),
      );
      expect(await leftsOf(ofLinks.rowsJoinedAt("right", rootParcels).blobsLinkedAt("left"))).toEqual([
        joinedRowOf(third, sent).link,
      ]);
    });

    it("are one joined row of a link that the blob linked to holds more than once", async () => {
      const { store, queryable } = await receiptStore();
      const repeatingCard = cardOf({ at: 9, to: there, others: [there, there] });
      const repeatingCardReceipt = receiptOf(repeatingCard, 13);
      await hold(store, repeatingCard, repeatingCardReceipt);
      const rows = await readRows(
        queryable.readsOf(await store.readHead()),
        ofLinks.rowsWhere("left", repeatingCardReceipt.link),
      );
      expect(sortedLinksOf(rows)).toEqual(
        sortedLinksOf([
          joinedRowOf(repeatingCardReceipt, { link: card.link }),
          joinedRowOf(repeatingCardReceipt, thereBlob),
        ]),
      );
    });

    it("give the fields of the row on the left and the link reached to rows taken of them", async () => {
      const { snapshot, queryable } = await receiptStore();
      const reachedAt = schema("Reached At", { at: integer(), to: link() });
      const taken = ofLinks.rowsTaking(reachedAt, (taking) => [
        taking.fieldAt("at", "left", "at"),
        taking.field("to", "right"),
      ]);
      const takenRead = (await readRows(queryable.readsOf(snapshot), taken)).map(
        ({ data }) => `${data.at} ${data.to.link}`,
      );
      expect(takenRead.toSorted()).toEqual(
        [`10 ${parcel.link}`, `10 ${here.link}`, `11 ${parcel.link}`, `11 ${there.link}`].toSorted(),
      );
    });

    it("give the fields of the rows their right is joined to, to rows taken of what is joined", async () => {
      const { snapshot, queryable } = await storeOfThree();
      const notedReceipt = schema("Noted Receipt", { receipt: link(), note: string() });
      const notesOf = async (joinedRows: typeof ofLinks) => {
        const rows = joinedRows
          .rowsJoinedAt("right", parcels)
          .rowsTaking(notedReceipt, (taking) => [
            taking.fieldAt("receipt", "left", "left"),
            taking.fieldAt("note", "right", "note"),
          ]);
        return (await readRows(queryable.readsOf(snapshot), rows))
          .map(({ data }) => `${data.receipt.link} ${data.note}`)
          .toSorted();
      };
      expect(await notesOf(ofLinks)).toEqual([`${third.link} sent`]);
      expect(await notesOf(ofClosure)).toEqual(
        [`${first.link} sent`, `${second.link} `, `${third.link} onward`, `${third.link} sent`].toSorted(),
      );
    });

    it("are joined again at the link that rows taken of them hold, which reaches what is two links away", async () => {
      const { snapshot, queryable } = await receiptStore();
      const reached = ofLinks.rowsTaking(destination, (taking) => [taking.field("to", "right")]);
      const twoAway = reached
        .rowsJoinedAtLinksOf("to")
        .rowsTaking(destination, (taking) => [taking.field("to", "right")]);
      expect((await readRows(queryable.readsOf(snapshot), twoAway)).map(({ data }) => data.to.link)).toEqual([
        schemaRoot.link,
      ]);
      expect(await queryable.readsOf(snapshot).bind(reached.rowsJoinedAtLinksOf("to")).readRootCount()).toBe(1);
    });

    it("are those of the snapshot read, also once those written after it were read", async () => {
      const { store, snapshot, queryable } = await receiptStore();
      const [lost, heldCountBefore] = [
        parcelOf({ at: 3 }),
        await queryable.readsOf(snapshot).bind(ofClosure).readRootCount(),
      ];
      const ofLost = receiptOf(lost, 14);
      await hold(store, lost, ofLost);
      const later = await store.readHead();
      expect(sortedLinksOf(await readRows(queryable.readsOf(later), ofLinks))).toEqual(
        sortedLinksOf([...rowsJoinedAtLinks, joinedRowOf(ofLost, toParcelSchema), joinedRowOf(ofLost, hereBlob)]),
      );
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), ofLinks))).toEqual(
        sortedLinksOf(rowsJoinedAtLinks),
      );
      expect(await queryable.readsOf(snapshot).bind(ofClosure).readRootCount()).toBe(heldCountBefore);
      expect(await queryable.readsOf(later).bind(ofClosure).readRootCount()).toBe(
        heldCountBefore + (await rowsJoinedAtClosureOf(ofLost, lost)).length,
      );
    });

    describe("where that is a row given of others", () => {
      const destinationsOf = (rows: RowQuery<typeof receipt>) =>
        rows.rowsTaking(destination, (taking) => [taking.field("to", "parcel")]);
      const linkRows = destinationsOf(receipts).linkRows();
      const rowsLinked = [sent, kept, here].map(destinationOf);
      const linksJoined = rowsLinked.flatMap((row) =>
        [destination, row.data.to].map((held) => joinedRowOf(linkRowOf(row), held)),
      );
      const closuresJoined = async () =>
        (await Promise.all(rowsLinked.map((row) => rowsJoinedAtClosureOf(linkRowOf(row), row)))).flat();

      it("are a joined row for each link that it holds and for each blob in its closure, whether or not the snapshot holds it", async () => {
        const { store, snapshot, queryable } = await receiptStore();
        await hold(store, ...rowsLinked);
        for (const each of [snapshot, await store.readHead(), snapshot])
          for (const [rows, expected] of [
            [linkRows.rowsJoinedAtLinksOf("link"), linksJoined],
            [linkRows.rowsJoinedAtClosureOf("link"), await closuresJoined()],
          ] as const) {
            expect(sortedLinksOf(await readRows(queryable.readsOf(each), rows))).toEqual(sortedLinksOf(expected));
            expect(await queryable.readsOf(each).bind(rows).readRootCount()).toBe(expected.length);
          }
      });

      it("are those of the rows of each group, joined within the group or once they are put together", async () => {
        const { snapshot, queryable } = await receiptStore();
        const ofEachTime = receipts.groupedBy("at");
        for (const rows of [
          ofEachTime.rowsOfEachGroup((group) => destinationsOf(group).linkRows().rowsJoinedAtClosureOf("link")),
          ofEachTime.rowsOfEachGroup((group) => destinationsOf(group).linkRows()).rowsJoinedAtClosureOf("link"),
        ])
          expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), rows))).toEqual(
            sortedLinksOf(await closuresJoined()),
          );
      });

      it("are joined again at the links reached", async () => {
        const { snapshot, queryable } = await receiptStore();
        const twoAway = linkRows
          .rowsJoinedAtLinksOf("link")
          .rowsTaking(destination, (taking) => [taking.field("to", "right")])
          .rowsJoinedAtLinksOf("to")
          .rowsTaking(destination, (taking) => [taking.field("to", "right")]);
        const rows = await readRows(queryable.readsOf(snapshot), twoAway);
        expect(rows.map(({ data }) => data.to.link).toSorted()).toEqual(
          sortedLinksOf([schemaRoot, parcel, here, there]),
        );
      });
    });
  });

  describe("rows put in order", () => {
    const ordered = rootParcels.orderedBy(ascending("at"));

    it("are an ordered row for each row, which holds its link and its index, the indexes from zero with none left out", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const rows = rowsInIndexOrder(await readRows(queryable.readsOf(snapshot), ordered));
      expect(rows.map(({ data }) => data.index)).toEqual([0, 1, 2, 3, 4]);
      expect(rows.map(({ data }) => data.row.link).toSorted()).toEqual(sortedLinksOf(variedParcels));
      expect(linksOf(rows)).toEqual(linksOf(rows.map(({ data }) => orderedRowOf(data.index, data.row))));
      expect(await queryable.readsOf(snapshot).bind(ordered).readRootCount()).toBe(variedParcels.length);
    });

    it("go by the items of an array one after another, one that another begins with first", async () => {
      const list = schema("List", { items: array(integer()), names: array(string()) });
      const itemsWritten = [[10], [2, 1], [2], [], [-1], [2, 1, -5]];
      const byItems = await heldRowsInOrder(
        queryableOn,
        list,
        itemsWritten.map((items) => ({ items, names: [] })),
        ascending("items"),
      );
      expect(byItems.map(({ data }) => data.items)).toEqual([[], [-1], [2], [2, 1], [2, 1, -5], [10]]);

      const namesWritten = [["b"], ["a", "b"], ["a"], [], ["a\u0000"], ["a", ""], ["Zoë"], ["a,b"], ['a"', "b"]];
      const byNames = await heldRowsInOrder(
        queryableOn,
        list,
        namesWritten.map((names) => ({ items: [], names })),
        descending("names"),
      );
      expect(byNames.map(({ data }) => data.names)).toEqual([
        ["b"],
        ["a,b"],
        ['a"', "b"],
        ["a\u0000"],
        ["a", "b"],
        ["a", ""],
        ["a"],
        ["Zoë"],
        [],
      ]);
    });

    it("are compared as other rows are, so those within a range of indexes are a part of the order", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const read = async (rows: typeof ordered) =>
        linksOf(await new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(rows));
      const order = await read(ordered);

      expect(await read(ordered.rowsWithin("index", 1, 3))).toEqual(order.slice(1, 3));
      expect(await read(ordered.rowsWithin("index", -2, 2))).toEqual(order.slice(0, 2));
      expect(await read(ordered.rowsWithin("index", 3, 99))).toEqual(order.slice(3));
      expect(await read(ordered.rowsWithin("index", 2, 2))).toEqual([]);
      expect(await read(ordered.rowsWithin("index", 4, 1))).toEqual([]);
      expect(await read(ordered.rowsWithin("index", -9, -1))).toEqual([]);
      expect(await read(ordered.rowsWhere("index", 0))).toEqual(order.slice(0, 1));
      expect(await read(ordered.rowsWithin("index", 0, 4).rowsWithin("index", 2, 9))).toEqual(order.slice(2, 4));
      expect(
        await queryable
          .readsOf(snapshot)
          .bind(ordered.rowsWithin("index", 1, 3))
          .readRootCount(),
      ).toBe(2);
    });

    it("hold the index of a row among the rows that were put in order, whatever they are compared by after", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const indexesOf = async (rows: typeof ordered) =>
        rowsInIndexOrder(await readRows(queryable.readsOf(snapshot), rows)).map(({ data }) => data.index);

      expect(await indexesOf(rootParcels.rowsWhere("to", toThere.link).orderedBy(ascending("at")))).toEqual([0, 1]);
      expect(await indexesOf(ordered.rowsWithin("index", 3, 5))).toEqual([3, 4]);
    });

    it("give the fields of the row each is of to rows taken of them, also where those rows were taken of others", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const inOrderOfAt = await new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(ordered);
      const noteAtIndex = schema("Note At Index", { index: integer(), note: string() });
      const notes = ordered
        .rowsWithin("index", 1, 4)
        .rowsTaking(noteAtIndex, (taking) => [taking.field("index", "index"), taking.fieldAt("note", "row", "note")]);
      expect(rowsInIndexOrder(await readRows(queryable.readsOf(snapshot), notes)).map(({ data }) => data)).toEqual(
        inOrderOfAt.slice(1, 4).map(({ data }, at) => ({ index: at + 1, note: data.note })),
      );

      const destinationAtIndex = schema("Destination At Index", { index: integer(), to: link() });
      const destinationsInOrder = destinations
        .orderedBy(ascending("to"))
        .rowsTaking(destinationAtIndex, (taking) => [
          taking.field("index", "index"),
          taking.fieldAt("to", "row", "to"),
        ]);
      const read = rowsInIndexOrder(await readRows(queryable.readsOf(snapshot), destinationsInOrder));
      expect(read.map(({ data }) => data.index)).toEqual([0, 1]);
      expect(read.map(({ data }) => data.to.link).toSorted()).toEqual([toHere.link, toThere.link].toSorted());
      const first = destinations.orderedBy(ascending("to")).rowsWithin("index", 0, 1);
      expect(await queryable.readsOf(snapshot).bind(first).readRootCount()).toBe(1);
    });

    it("give a field that the row each is of may leave out to rows that may leave it out as well", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const weighed = schema("Weighed", { at: integer(), weight: optional(integer()) });
      const weightAtIndex = schema("Weight At Index", {
        index: integer(),
        at: integer(),
        weight: optional(integer()),
      });
      const weights = rootParcels.rowsTaking(weighed, (taking) => [
        taking.field("at", "at"),
        taking.field("weight", "weight"),
      ]);
      const page = weights
        .orderedBy(ascending("at"))
        .rowsWithin("index", 0, 5)
        .rowsTaking(weightAtIndex, (taking) => [
          taking.field("index", "index"),
          taking.fieldAt("at", "row", "at"),
          taking.fieldAt("weight", "row", "weight"),
        ]);

      const rows = rowsInIndexOrder(await readRows(queryable.readsOf(snapshot), page));
      const weightAt = (at: number) => variedParcels.find(({ data }) => data.at === at)?.data.weight;
      expect(linksOf(rows)).toEqual(
        linksOf(
          rows.map(({ data: { index, at } }) => {
            const weight = weightAt(at);
            return encodeObject(weightAtIndex, weight === undefined ? { index, at } : { index, at, weight });
          }),
        ),
      );
      expect(rows.map(({ data }) => data.index)).toEqual([0, 1, 2, 3, 4]);
      expect(rows.filter(({ data }) => !("weight" in data)).map(({ data }) => data.at)).toEqual([7]);
    });

    it("are joined rows in order as well, by the links of the rows on their sides", async () => {
      const store = newStore();
      const [sent, kept] = [parcelOf({ at: 1 }), parcelOf({ at: 2 })];
      const written = [receiptOf(sent, 10), receiptOf(kept, 11), receiptOf(sent, 12)];
      await hold(store, sent, kept, ...written);
      const receiptAtIndex = schema("Receipt At Index", { index: integer(), receipt: link(), parcel: link() });
      const receiptsInOrder = receipts
        .rowsJoinedAt("parcel", parcels)
        .orderedBy(ascending("right"), ascending("left"))
        .rowsTaking(receiptAtIndex, (taking) => [
          taking.field("index", "index"),
          taking.fieldAt("receipt", "row", "left"),
          taking.fieldAt("parcel", "row", "right"),
        ]);

      const rows = rowsInIndexOrder(
        await readRows(queryableOn(store).readsOf(await store.readHead()), receiptsInOrder),
      );
      expect(rows.map(({ data }) => data.index)).toEqual([0, 1, 2]);
      expect(Object.fromEntries(rows.map(({ data }) => [data.receipt.link, data.parcel.link]))).toEqual(
        Object.fromEntries(written.map(({ data, link }) => [link, data.parcel.link])),
      );
    });

    it("are read as the rows they link to where those were taken of others, and go by the links of rows taken of others", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const inOrderOfTo = inOrder(destinationsWritten, ({ data }) => data.to.link);
      const read = await new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(
        destinations.orderedBy(descending("to")),
      );
      expect(linksOf(read)).toEqual(linksOf(inOrderOfTo.toReversed()));

      const joinedRows = destinations.rowsJoinedWhere(rootParcels, (sides) => [sides.same("to", "to")]);
      const byLeft = await new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(
        joinedRows.orderedBy(ascending("left"), ascending("right")),
      );
      expect(byLeft).toHaveLength(variedParcels.length);
      const leftLinks = byLeft.map(({ data }) => data.left.link);
      expect(leftLinks).toEqual(leftLinks.toSorted());
    });

    it("are read a page at a time as the rows they link to, which read the row given of others at their left and the object the snapshot holds at their right", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const joinedRows = destinations.rowsJoinedWhere(rootParcels, (sides) => [sides.same("to", "to")]);
      const joinedInOrder = joinedRows.orderedBy(ascending("left"), ascending("right"));
      const all = await new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(joinedInOrder);
      const page = await new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(
        joinedInOrder.rowsWithin("index", 1, 3),
      );
      expect(linksOf(page)).toEqual(linksOf(all.slice(1, 3)));
      for (const row of page) {
        expect(await snapshot.get(row.link)).toBeUndefined();
        expect(await snapshot.get(row.data.left.link)).toBeUndefined();
        const left = new DataObject(await row.readLinkedObject(row.data.left.link), destinations.rowSchema);
        const right = new DataObject(await row.readLinkedObject(row.data.right.link), parcel);
        expect(left.data.to.link).toBe(right.data.to.link);
      }
    });

    it("are not read as the rows they link to where they are a union of two orders, and nothing is bound before that is told", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const queriesBound: Query[] = [];
      const reads = queryable.readsOf(snapshot);
      const recording: InputReads = {
        bind(query) {
          queriesBound.push(query);
          return reads.bind(query);
        },
      };
      const recordingQueryable: Queryable = {
        store: queryable.store,
        readsOf: () => recording,
      };
      await expect(
        new QueryableSnapshot(recordingQueryable, snapshot).rowsInOrderOf(ordered.union(ordered)),
      ).rejects.toThrow("rows of Ordered Row are not those of one ordering");
      expect(queriesBound).toEqual([]);
    });

    it("are those of the snapshot read, where a row holds the index it had among the rows of that snapshot", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const [late, early] = [parcelOf({ at: 9 }), parcelOf({ at: 3 })];
      const inOrderOfAt = parcels.orderedBy(ascending("at"));
      await hold(store, late);
      const before = await store.readHead();
      await hold(store, early);
      const after = await store.readHead();

      const order = await new QueryableSnapshot(queryable, after).rowsInOrderOf(inOrderOfAt);
      expect(sortedLinksOf(order)).toEqual(sortedLinksOf([early, late]));
      expect(sortedLinksOf(await readRows(queryable.readsOf(after), inOrderOfAt))).toEqual(
        sortedLinksOf(order.map((row, index) => orderedRowOf(index, row))),
      );
      expect(linksOf(await readRows(queryable.readsOf(before), inOrderOfAt))).toEqual([orderedRowOf(0, late).link]);
      expect(
        linksOf(await new QueryableSnapshot(queryable, after).rowsInOrderOf(inOrderOfAt.rowsWithin("index", 0, 1))),
      ).toEqual(linksOf(order.slice(0, 1)));
    });

    it("are none where there are no rows", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      expect(await readRows(queryable.readsOf(await store.readHead()), cards.orderedBy(ascending("at")))).toEqual([]);
      expect(await rowsInOrder(queryable, await store.readHead(), cards, ascending("at"))).toEqual([]);
    });
  });

  describe("the rows unnested of an array or a set of links", () => {
    const looped = routeOf("looped", [here, there, here], [there, here]);
    const empty = routeOf("empty", [], []);
    const direct = routeOf("direct", [there], [here]);
    const stops = routes.rowsUnnestedAt("stops");

    async function routesHeld() {
      const store = newStore();
      await hold(store, looped, empty, direct);
      return { store, snapshot: await store.readHead(), queryable: queryableOn(store) };
    }

    it("are an unnested row for each item of each row, which holds the link of the row, the index of the item and its link, also where two items hold the same", async () => {
      const { snapshot, queryable } = await routesHeld();
      const unnestedRows = [looped, empty, direct].flatMap((row) =>
        row.data.stops.map((stop, index) => unnestedRowOf(row, index, stop)),
      );
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), stops))).toEqual(sortedLinksOf(unnestedRows));
      expect(await queryable.readsOf(snapshot).bind(stops).readRootCount()).toBe(4);
    });

    it("are those of a set as well, each at its index among the items the set holds", async () => {
      const { snapshot, queryable } = await routesHeld();
      const unnestedRows = [looped, empty, direct].flatMap((row) =>
        row.data.hubs.map((hub, index) => unnestedRowOf(row, index, hub)),
      );
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), routes.rowsUnnestedAt("hubs")))).toEqual(
        sortedLinksOf(unnestedRows),
      );
    });

    it("are compared as other rows are, by the row, the index and the link of each", async () => {
      const { snapshot, queryable } = await routesHeld();
      const read = async (rows: typeof stops) => sortedLinksOf(await readRows(queryable.readsOf(snapshot), rows));
      expect(await read(stops.rowsWhere("item", toThere.link))).toEqual(
        sortedLinksOf([unnestedRowOf(looped, 1, toThere), unnestedRowOf(direct, 0, toThere)]),
      );
      expect(await read(stops.rowsWithin("index", 1, 9))).toEqual(
        sortedLinksOf([unnestedRowOf(looped, 1, toThere), unnestedRowOf(looped, 2, toHere)]),
      );
      expect(await read(stops.rowsWhere("row", direct.link))).toEqual([unnestedRowOf(direct, 0, toThere).link]);
    });

    it("give the fields of the row each is of to rows taken of them, also where those rows were taken of others", async () => {
      const { snapshot, queryable } = await routesHeld();
      const stopOfRoute = schema("Stop Of Route", { name: string(), stop: link() });
      const namedStops = schema("Named Stops", { name: string(), stops: array(link()) });
      const taken = routes.rowsTaking(namedStops, (taking) => [
        taking.field("name", "name"),
        taking.field("stops", "stops"),
      ]);
      const stopsOfRoutes = [
        stops.rowsTaking(stopOfRoute, (taking) => [
          taking.fieldAt("name", "row", "name"),
          taking.field("stop", "item"),
        ]),
        taken
          .rowsUnnestedAt("stops")
          .rowsTaking(stopOfRoute, (taking) => [taking.fieldAt("name", "row", "name"), taking.field("stop", "item")]),
      ];
      const stopsHeld = [
        { name: "looped", stop: here },
        { name: "looped", stop: there },
        { name: "direct", stop: there },
      ].map((data) => encodeObject(stopOfRoute, data));
      for (const rows of stopsOfRoutes)
        expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), rows))).toEqual(sortedLinksOf(stopsHeld));
    });

    it("are joined with other rows where an unnested row holds under its item the link that those hold under a field", async () => {
      const { store, queryable } = await routesHeld();
      const [toward, back] = [parcelOf({ at: 1, to: there }), parcelOf({ at: 2, to: here })];
      await hold(store, toward, back);
      const stopReached = schema("Stop Reached", { route: link(), index: integer(), parcel: link() });
      const reached = stops
        .rowsJoinedWhere(parcels, (sides) => [sides.same("item", "to")])
        .rowsTaking(stopReached, (taking) => [
          taking.fieldAt("route", "left", "row"),
          taking.fieldAt("index", "left", "index"),
          taking.field("parcel", "right"),
        ]);
      const stopsReached = [
        [looped, 0, back],
        [looped, 1, toward],
        [looped, 2, back],
        [direct, 0, toward],
      ] as const;
      expect(sortedLinksOf(await readRows(queryable.readsOf(await store.readHead()), reached))).toEqual(
        sortedLinksOf(
          stopsReached.map(([row, index, parcel]) => encodeObject(stopReached, { route: row, index, parcel })),
        ),
      );
    });

    it("are unnested of rows that were taken of others, and link under row to each of those that holds an item", async () => {
      const { snapshot, queryable } = await routesHeld();
      const stopsAlone = schema("Stops Alone", { stops: array(link()) });
      const taken = routes.rowsTaking(stopsAlone, (taking) => [taking.field("stops", "stops")]);
      const written = await Promise.all(
        [looped, empty, direct].map(async (route) =>
          encodeObject(stopsAlone, {
            stops: await Promise.all(route.data.stops.map(({ link }) => route.readLinkedBlob(link))),
          }),
        ),
      );
      const unnestedRows = written.flatMap((row) =>
        row.data.stops.map((stop, index) => unnestedRowOf(row, index, stop)),
      );

      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), taken.rowsUnnestedAt("stops")))).toEqual(
        sortedLinksOf(unnestedRows),
      );
      const ofUnnestedRows = await readRows(
        queryable.readsOf(snapshot),
        taken.rowsUnnestedAt("stops").blobsLinkedAt("row").rowsOf(stopsAlone),
      );
      expect(sortedLinksOf(ofUnnestedRows)).toEqual(sortedLinksOf(written.filter(({ data }) => data.stops.length > 0)));
    });

    it("are not read as the rows they are unnested of in the order of their indexes, as an index is the place of an item in one array alone", async () => {
      const { snapshot, queryable } = await routesHeld();
      for (const unnestedRows of [stops, stops.rowsWithin("index", 0, 1)]) {
        // @ts-expect-error: rows of Unnested Row are not those of Ordered Row.
        await expect(new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(unnestedRows)).rejects.toThrow(
          "rows of Unnested Row are not those of one ordering",
        );
      }
    });

    it("are read within what is given of each group", async () => {
      const { snapshot, queryable } = await routesHeld();
      const firstStops = routes
        .groupedBy("name")
        .rowsOfEachGroup((group) => group.rowsUnnestedAt("stops").rowsWhere("index", 0));
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), firstStops))).toEqual(
        sortedLinksOf([unnestedRowOf(looped, 0, toHere), unnestedRowOf(direct, 0, toThere)]),
      );
    });

    it("are none where there are no rows", async () => {
      const store = newStore();
      expect(await readRows(queryableOn(store).readsOf(await store.readHead()), stops)).toEqual([]);
    });
  });

  describe("the rows given of each group", () => {
    const sent = [
      parcelOf({ to: here, at: 10 }),
      parcelOf({ to: here, at: 20 }),
      parcelOf({ to: here, at: 30, note: "late" }),
      parcelOf({ to: there, at: 40 }),
      parcelOf({ to: there, at: 5 }),
    ] as const;
    const [atTen, atTwenty, late, atForty, atFive] = sent;
    const firstByAt = (group: RowQuery<typeof parcel>) => group.orderedBy(ascending("at")).rowsWithin("index", 0, 1);

    async function storeOfSent() {
      const store = newStore();
      await hold(store, ...sent);
      return { snapshot: await store.readHead(), queryable: queryableOn(store) };
    }

    /**
     * why: which row goes first is the queryable's to tell, so what each group gives is told by what the same
     * gives of the rows of that group alone. Two groups may give one row alike, which is one row of what they give.
     */
    async function givenOfEachAlone<G extends SchemaObject, S extends SchemaObject>(
      queryable: Queryable,
      snapshot: Snapshot,
      groups: readonly RowQuery<G>[],
      given: (group: RowQuery<G>) => RowQuery<S>,
    ) {
      const links = new Set<Link<unknown>>();
      for (const group of groups)
        for (const { link } of await readRows(queryable.readsOf(snapshot), given(group))) links.add(link);
      return [...links].toSorted();
    }

    const byTo = [parcels.rowsWhere("to", toHere.link), parcels.rowsWhere("to", toThere.link)] as const;

    it("are what is given of the rows that hold each value under the field, put together", async () => {
      const { snapshot, queryable } = await storeOfSent();
      const inOrderOf = (group: RowQuery<typeof parcel>) => group.orderedBy(ascending("at"));
      const inOrderOfEach = parcels.groupedBy("to").rowsOfEachGroup(inOrderOf);
      const inOrderRead = await readRows(queryable.readsOf(snapshot), inOrderOfEach);
      expect(sortedLinksOf(inOrderRead)).toEqual(await givenOfEachAlone(queryable, snapshot, byTo, inOrderOf));
      expect(inOrderRead.map(({ data }) => data.index).toSorted()).toEqual([0, 0, 1, 1, 2]);

      const firstOfEach = parcels.groupedBy("to").rowsOfEachGroup(firstByAt);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), firstOfEach))).toEqual(
        await givenOfEachAlone(queryable, snapshot, byTo, firstByAt),
      );
      expect(await queryable.readsOf(snapshot).bind(firstOfEach).readRootCount()).toBe(2);
    });

    it("are the rows grouped where each group gives its own", async () => {
      const { snapshot, queryable } = await storeOfSent();
      const each = parcels.groupedBy("to").rowsOfEachGroup((group) => group);
      expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), each))).toEqual(sortedLinksOf(sent));
    });

    it("are read of a group as of other rows: compared, put together and taken of", async () => {
      const { snapshot, queryable } = await storeOfSent();
      const chosenOf = (group: RowQuery<typeof parcel>) =>
        group.rowsWithin("at", 5, 11).union(group.rowsWhere("note", "late")).orderedBy(ascending("at"));
      const chosen = await readRows(queryable.readsOf(snapshot), parcels.groupedBy("to").rowsOfEachGroup(chosenOf));
      expect(sortedLinksOf(chosen)).toEqual(await givenOfEachAlone(queryable, snapshot, byTo, chosenOf));
      expect(chosen.map(({ data }) => data.row.link).toSorted()).toEqual(sortedLinksOf([atTen, late, atFive]));

      const earliestOf = (group: RowQuery<typeof parcel>) =>
        firstByAt(group).rowsTaking(parcel, (taking) => [
          taking.fieldAt("at", "row", "at"),
          taking.fieldAt("to", "row", "to"),
          taking.fieldAt("weight", "row", "weight"),
          taking.fieldAt("note", "row", "note"),
        ]);
      const earliest = parcels.groupedBy("to").rowsOfEachGroup(earliestOf);
      const earliestRead = await readRows(queryable.readsOf(snapshot), earliest);
      expect(sortedLinksOf(earliestRead)).toEqual(await givenOfEachAlone(queryable, snapshot, byTo, earliestOf));
      expect(earliestRead).toHaveLength(2);
      expect(
        sortedLinksOf(await readRows(queryable.readsOf(snapshot), earliest.rowsWhere("to", toThere.link))),
      ).toEqual(await givenOfEachAlone(queryable, snapshot, byTo.slice(1), earliestOf));
    });

    it("hold a row once that two groups give", async () => {
      const { snapshot, queryable } = await storeOfSent();
      const note = schema("Note", { note: string() });
      const notes = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) => group.rowsTaking(note, (taking) => [taking.field("note", "note")]));
      const rows = await readRows(queryable.readsOf(snapshot), notes);
      expect(rows.map(({ data }) => data.note).toSorted()).toEqual(["", "late"]);
      expect(await queryable.readsOf(snapshot).bind(notes).readRootCount()).toBe(2);
    });

    it("are given of the groups of a link, a string, an integer and a boolean", async () => {
      const store = newStore();
      const [openHere, shutThere, openThere, shutHere] = [
        cardOf({ name: "a", isOpen: true, at: 1, to: here }),
        cardOf({ name: "b", isOpen: false, at: 1, to: there }),
        cardOf({ name: "c", isOpen: true, at: 2, to: there }),
        cardOf({ name: "d", isOpen: false, at: 2, to: here }),
      ] as const;
      await hold(store, openHere, shutThere, openThere, shutHere);
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      const firstByName = (group: RowQuery<typeof card>) =>
        group.orderedBy(ascending("name")).rowsWithin("index", 0, 1);
      const firstOfEachBy = async (field: "to" | "name" | "at" | "isOpen") =>
        sortedLinksOf(await readRows(queryable.readsOf(snapshot), cards.groupedBy(field).rowsOfEachGroup(firstByName)));
      const firstAlone = (...groups: readonly RowQuery<typeof card>[]) =>
        givenOfEachAlone(queryable, snapshot, groups, firstByName);

      expect(await firstOfEachBy("to")).toEqual(
        await firstAlone(cards.rowsWhere("to", toHere.link), cards.rowsWhere("to", toThere.link)),
      );
      expect(await firstOfEachBy("name")).toEqual(
        sortedLinksOf([openHere, shutThere, openThere, shutHere].map((first) => orderedRowOf(0, first))),
      );
      expect(await firstOfEachBy("at")).toEqual(await firstAlone(cards.rowsWhere("at", 1), cards.rowsWhere("at", 2)));
      expect(await firstOfEachBy("isOpen")).toEqual(
        await firstAlone(cards.rowsWhere("isOpen", true), cards.rowsWhere("isOpen", false)),
      );
      for (const field of ["to", "at", "isOpen"] as const) expect(await firstOfEachBy(field)).toHaveLength(2);
    });

    it("join a row of a group to the rows of that group alone", async () => {
      const store = newStore();
      const linked = receiptOf(atTen, 2);
      const [inOneGroup, inAnother] = [receiptOf(linked, 2), receiptOf(linked, 1)];
      await hold(store, atTen, linked, inOneGroup, inAnother);
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];

      const joinedInEach = receipts.groupedBy("at").rowsOfEachGroup((group) => group.rowsJoinedAt("parcel", group));
      expect(linksOf(await readRows(queryable.readsOf(snapshot), joinedInEach))).toEqual([
        joinedRowOf(inOneGroup, linked).link,
      ]);
      expect(
        sortedLinksOf(await readRows(queryable.readsOf(snapshot), receipts.rowsJoinedAt("parcel", receipts))),
      ).toEqual(sortedLinksOf([joinedRowOf(inOneGroup, linked), joinedRowOf(inAnother, linked)]));
    });

    it("read what the rows of a group link to, which is in each group that links to it", async () => {
      const store = newStore();
      const written = [receiptOf(atTen, 1), receiptOf(atTwenty, 1), receiptOf(atTwenty, 2), receiptOf(late, 2)];
      const linkingAlike = [receiptOf(atForty, 3), receiptOf(atForty, 4)];
      await hold(store, atTen, atTwenty, late, atForty, ...written, ...linkingAlike);
      const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
      const inOrderOf = (group: RowQuery<typeof receipt>) =>
        group.blobsLinkedAt("parcel").rowsOf(parcel).orderedBy(ascending("at"));
      const parcelsInOrder = await readRows(
        queryable.readsOf(snapshot),
        receipts.groupedBy("at").rowsOfEachGroup(inOrderOf),
      );

      const byAt = [1, 2, 3, 4].map((at) => receipts.rowsWhere("at", at));
      expect(sortedLinksOf(parcelsInOrder)).toEqual(await givenOfEachAlone(queryable, snapshot, byAt, inOrderOf));
      expect([...new Set(parcelsInOrder.map(({ data }) => data.row.link))].toSorted()).toEqual(
        sortedLinksOf([atTen, atTwenty, late, atForty]),
      );

      const givenAlike = receipts.rowsWithin("at", 3, 5).groupedBy("at").rowsOfEachGroup(inOrderOf);
      expect(linksOf(await readRows(queryable.readsOf(snapshot), givenAlike))).toEqual([orderedRowOf(0, atForty).link]);
      expect(await queryable.readsOf(snapshot).bind(givenAlike).readRootCount()).toBe(1);
    });

    it("are given of the groups within a group, each a part of that group alone", async () => {
      const { snapshot, queryable } = await storeOfSent();
      const firstsOf = async (firstOfEach: ReturnType<typeof firstByAt>) =>
        sortedLinksOf(await readRows(queryable.readsOf(snapshot), firstOfEach));
      const firstOfEachNote = (group: RowQuery<typeof parcel>) => group.groupedBy("note").rowsOfEachGroup(firstByAt);
      const firstAlone = (...groups: readonly RowQuery<typeof parcel>[]) =>
        givenOfEachAlone(queryable, snapshot, groups, firstByAt);
      const [ofHere, ofThere] = byTo;

      expect(await firstsOf(parcels.groupedBy("to").rowsOfEachGroup(firstOfEachNote))).toEqual(
        await firstAlone(ofHere.rowsWhere("note", ""), ofHere.rowsWhere("note", "late"), ofThere.rowsWhere("note", "")),
      );
      expect(await firstsOf(firstOfEachNote(parcels))).toEqual(
        await firstAlone(parcels.rowsWhere("note", ""), parcels.rowsWhere("note", "late")),
      );
    });

    describe("of groupings declared alike", () => {
      type Group = RowQuery<typeof parcel>;
      const grouped = parcels.groupedBy("to");
      const pairsOfOneNote = (left: Group, right: Group) =>
        left.rowsJoinedWhere(right, (sides) => [sides.same("note", "note")]);

      it("are put together as those that each gives, in either order", async () => {
        const { snapshot, queryable } = await storeOfSent();
        const [early, noted] = [
          grouped.rowsOfEachGroup((group) => group.rowsWithin("at", 5, 11)),
          grouped.rowsOfEachGroup((group) => group.rowsWhere("note", "late")),
        ];
        for (const together of [early.union(noted), noted.union(early)]) {
          expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), together))).toEqual(
            sortedLinksOf([atTen, atFive, late]),
          );
          expect(await queryable.readsOf(snapshot).bind(together).readRootCount()).toBe(3);
        }
      });

      it("join a row of a group to each row that another of them gives, which reads none of that group", async () => {
        const { snapshot, queryable } = await storeOfSent();
        const early = grouped.rowsOfEachGroup((group) => group.rowsWithin("at", 5, 21));
        const joinedInEach = grouped.rowsOfEachGroup((group) => pairsOfOneNote(group, early));
        expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), joinedInEach))).toEqual(
          sortedLinksOf(
            [atTen, atTwenty, atForty, atFive].flatMap((left) =>
              [atTen, atTwenty, atFive].map((right) => joinedRowOf(left, right)),
            ),
          ),
        );
      });

      it("read the rows of the inner group where one is given within another, whichever of the two groups is told", async () => {
        const { snapshot, queryable } = await storeOfSent();
        const pairsWithinEach = (pairs: (outer: Group, inner: Group) => ReturnType<typeof pairsOfOneNote>) =>
          grouped.rowsOfEachGroup((outer) =>
            grouped.rowsOfEachGroup((inner) => pairs(outer, inner)).rowsJoinedAt("left", outer),
          );
        const [ofOuter, ofInner] = [
          pairsWithinEach((outer, inner) => pairsOfOneNote(outer, inner)),
          pairsWithinEach((_, inner) => pairsOfOneNote(inner, inner)),
        ];
        const pairsInOneGroup = [
          ...[atTen, atTwenty].flatMap((left) => [atTen, atTwenty].map((right) => joinedRowOf(left, right))),
          joinedRowOf(late, late),
          ...[atForty, atFive].flatMap((left) => [atForty, atFive].map((right) => joinedRowOf(left, right))),
        ];
        const joinedToLeft = sortedLinksOf(pairsInOneGroup.map((pair) => joinedRowOf(pair, { link: pair.left })));

        for (const rows of [ofOuter, ofInner, ofOuter.union(ofInner), ofInner.union(ofOuter)])
          expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), rows))).toEqual(joinedToLeft);
      });

      it("read a group within the inner group where rows are given of it there, and a group of other rows where the inner one is given within it", async () => {
        const { snapshot, queryable } = await storeOfSent();
        const firstOfEachNoteWithin = grouped.rowsOfEachGroup((outer) =>
          grouped
            .rowsOfEachGroup((inner) => inner.groupedBy("note").rowsOfEachGroup(firstByAt))
            .rowsJoinedAt("row", outer),
        );
        expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), firstOfEachNoteWithin))).toEqual(
          sortedLinksOf([atTen, late, atFive].map((first) => joinedRowOf(orderedRowOf(0, first), first))),
        );

        const pairsOfEachNote = grouped.rowsOfEachGroup((outer) =>
          parcels
            .groupedBy("note")
            .rowsOfEachGroup((ofOneNote) =>
              grouped.rowsOfEachGroup((inner) => pairsOfOneNote(ofOneNote, inner)).rowsJoinedAt("left", outer),
            ),
        );
        const unnoted = [atTen, atTwenty, atForty, atFive];
        const pairs = [
          ...unnoted.flatMap((left) => unnoted.map((right) => joinedRowOf(left, right))),
          joinedRowOf(late, late),
        ];
        expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), pairsOfEachNote))).toEqual(
          sortedLinksOf(pairs.map((pair) => joinedRowOf(pair, { link: pair.left }))),
        );
      });

      it("read the rows of the group at hand where those kept of another of them are told", async () => {
        const { snapshot, queryable } = await storeOfSent();
        const groupsKept: Group[] = [];
        grouped.rowsOfEachGroup((group) => {
          groupsKept.push(group);
          return group;
        });
        const [groupKept] = groupsKept;
        assert.exists(groupKept);
        const firstOfEach = grouped.rowsOfEachGroup(() => firstByAt(groupKept));
        expect(sortedLinksOf(await readRows(queryable.readsOf(snapshot), firstOfEach))).toEqual(
          await givenOfEachAlone(queryable, snapshot, byTo, firstByAt),
        );
      });
    });

    it("are those of the snapshot read, where a group holds the rows it had in that snapshot", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const firstOfEach = parcels.groupedBy("to").rowsOfEachGroup(firstByAt);
      await hold(store, atTwenty);
      const before = await store.readHead();
      await hold(store, atTen, atForty);
      const after = await store.readHead();

      expect(sortedLinksOf(await readRows(queryable.readsOf(after), firstOfEach))).toEqual(
        await givenOfEachAlone(queryable, after, byTo, firstByAt),
      );
      expect(await queryable.readsOf(after).bind(firstOfEach).readRootCount()).toBe(2);
      expect(linksOf(await readRows(queryable.readsOf(before), firstOfEach))).toEqual([orderedRowOf(0, atTwenty).link]);
    });

    it("are none where there are no rows to group", async () => {
      const store = newStore();
      const queryable = queryableOn(store);
      const firstOfEach = parcels.groupedBy("to").rowsOfEachGroup(firstByAt);
      expect(await readRows(queryable.readsOf(await store.readHead()), firstOfEach)).toEqual([]);
      expect(
        await queryable
          .readsOf(await store.readHead())
          .bind(firstOfEach)
          .readRootCount(),
      ).toBe(0);
    });

    it("are refused where the rows of a group are read outside what is given of that group, whether or not there are rows to group", async () => {
      const emptyStore = newStore();
      const empty = { snapshot: await emptyStore.readHead(), queryable: queryableOn(emptyStore) };
      const rowsOfGroups: RowQuery<typeof parcel>[] = [];
      parcels.groupedBy("to").rowsOfEachGroup((group) => {
        rowsOfGroups.push(group);
        return group;
      });
      const [group] = rowsOfGroups;
      assert.exists(group);
      const givenOfAnotherGroup = parcels.groupedBy("at").rowsOfEachGroup((another) => another.union(group));
      const refusal = "the rows of a group of Parcel are read outside what is given of each group";

      for (const { snapshot, queryable } of [await storeOfSent(), empty])
        for (const rows of [group, group.rowsWhere("at", 10), parcels.union(group), givenOfAnotherGroup]) {
          expect(() => queryable.readsOf(snapshot).bind(rows)).toThrow(refusal);
        }
    });
  });

  describe("rows within a range of a field", () => {
    it("are those of the rows compared that hold an integer from the start on and below the end", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const atsWithin = async (start: number, end: number) =>
        (await readRows(queryable.readsOf(snapshot), rootParcels.rowsWithin("at", start, end)))
          .map(({ data }) => data.at)
          .toSorted((one, other) => one - other);

      expect(await atsWithin(5, 23)).toEqual([5, 7]);
      expect(await atsWithin(6, 24)).toEqual([7, 23]);
      expect(await atsWithin(-10, 5)).toEqual([]);
      expect(await atsWithin(23, 23)).toEqual([]);
      expect(await atsWithin(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).toEqual([5, 7, 23, 300, 70_000]);
      expect(
        await queryable
          .readsOf(snapshot)
          .bind(rootParcels.rowsWithin("at", 5, 301))
          .readRootCount(),
      ).toBe(4);
    });

    it("are those of rows taken of others that hold one", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const moments = rootParcels.rowsTaking(moment, (taking) => [taking.field("at", "at")]);
      const rows = inOrder(
        await readRows(queryable.readsOf(snapshot), moments.rowsWithin("at", 7, 301)),
        ({ data }) => data.at,
      );
      expect(rows.map(({ data }) => data.at)).toEqual([7, 23, 300]);
    });
  });

  async function spansHeld() {
    const store = newStore();
    await hold(store, ...writtenSpans);
    const [snapshot, queryable] = [await store.readHead(), queryableOn(store)];
    const namesIn = async (rows: RowQuery<typeof span>) =>
      (await readRows(queryable.readsOf(snapshot), rows)).map(({ data }) => data.name).toSorted();
    return { snapshot, queryable, namesIn };
  }

  async function pairsAtMostUnlikeOrder(valueField: FieldHeld, values: readonly ValueHeld[]) {
    const held = schema("Held", { value: valueField });
    const pair = schema("Pair", { one: valueField, other: valueField, oneAt: integer(), otherAt: integer() });
    const store = newStore();
    const heldValues = values.map((value) => ({ value, object: encodeObject(held, { value }) }));
    await hold(store, ...heldValues.map(({ object }) => object));
    const queryable = queryableOn(store);
    const ordered = await rowsInOrder(queryable, await store.readHead(), heldBlobs.rowsOf(held), ascending("value"));
    // why: a link that was read is written again of the blob it leads to, so each pair is written of the values
    // as they were given, in the order their rows were read in.
    const valuesInOrder = ordered.map(({ link }) => {
      const written = heldValues.find(({ object }) => object.link === link);
      assert.exists(written);
      return written.value;
    });
    const pairs = valuesInOrder.flatMap((one, oneAt) =>
      valuesInOrder.map((other, otherAt) => encodeObject(pair, { one, other, oneAt, otherAt })),
    );
    await hold(store, ...pairs);
    const kept = await readRows(
      queryable.readsOf(await store.readHead()),
      heldBlobs.rowsOf(pair).rowsAtMost("one", "other"),
    );
    const keptLinks = new Set(linksOf(kept));
    return pairs
      .filter(({ link, data }) => keptLinks.has(link) !== data.oneAt <= data.otherAt)
      .map(({ data }) => [data.one, data.other]);
  }

  describe("rows where one field holds at most what another does", () => {
    it("hold a row whose values are the same with either field as the bound, one whose values differ with one field alone as the bound, and none that lacks either value", async () => {
      const { snapshot, queryable, namesIn } = await spansHeld();
      const [toLast, toFirst] = [spans.rowsAtMost("first", "last"), spans.rowsAtMost("last", "first")];
      const [namesToLast, namesToFirst] = [await namesIn(toLast), await namesIn(toFirst)];
      expect([...namesToLast, ...namesToFirst].toSorted()).toEqual(["even", "even", "falling", "rising"]);
      expect(await queryable.readsOf(snapshot).bind(toLast).readRootCount()).toBe(namesToLast.length);
      expect(await queryable.readsOf(snapshot).bind(toFirst).readRootCount()).toBe(namesToFirst.length);
    });

    it("hold a row where its value under the field comes no later than that under the bound in the order the queryable puts rows in, under fields of each type", async () => {
      const valuesOfFields: readonly (readonly [FieldHeld, readonly ValueHeld[]])[] = [
        [integer(), [Number.MAX_SAFE_INTEGER, -24, 0, 2 ** 40, -1, 24, Number.MIN_SAFE_INTEGER, 1]],
        [string(), ["alice", "", "\u{1F600}", "Zoë", "a\u0000b", "\u0000", "Al", "￿"]],
        [bytes(), [Uint8Array.of(1, 1), Uint8Array.of(2), Uint8Array.of(), Uint8Array.of(1)]],
        [boolean(), [true, false]],
        [link(), [there, here]],
        [array(integer()), [[10], [], [3, 1], [2]]],
        [set(integer()), [setOf([10]), setOf([]), setOf([3, 1]), setOf([2])]],
      ];
      for (const [valueField, values] of valuesOfFields)
        expect(await pairsAtMostUnlikeOrder(valueField, values)).toEqual([]);
    });

    it("are those of rows taken of others whose fields hold the values compared", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const weighed = schema("Weighed", { at: integer(), weight: optional(integer()) });
      const weighings = rootParcels.rowsTaking(weighed, (taking) => [
        taking.field("at", "at"),
        taking.field("weight", "weight"),
      ]);
      const atsIn = async (rows: RowQuery<typeof weighed>) =>
        (await readRows(queryable.readsOf(snapshot), rows)).map(({ data }) => data.at);
      const ats = [
        ...(await atsIn(weighings.rowsAtMost("weight", "at"))),
        ...(await atsIn(weighings.rowsAtMost("at", "weight"))),
      ];
      expect(ats.toSorted((one, other) => one - other)).toEqual([5, 23, 300, 70_000]);
    });
  });

  describe("rows that lack a value under a field", () => {
    it("are those of the rows compared that hold nothing under it", async () => {
      const { snapshot, queryable } = await storeOfRootParcels();
      const weightless = rootParcels.rowsLacking("weight");
      expect(linksOf(await readRows(queryable.readsOf(snapshot), weightless))).toEqual(
        linksOf(variedParcels.filter(({ data }) => data.weight === undefined)),
      );
      expect(await queryable.readsOf(snapshot).bind(weightless).readRootCount()).toBe(1);
    });

    it("hold once a row that lacks a value under each of two fields, where those that lack one are put together with those that lack the other", async () => {
      const { snapshot, queryable, namesIn } = await spansHeld();
      const lackingEither = spans.rowsLacking("first").union(spans.rowsLacking("last"));
      expect(await namesIn(lackingEither)).toEqual(["closed", "empty", "opened"]);
      expect(await queryable.readsOf(snapshot).bind(lackingEither).readRootCount()).toBe(3);
    });

    it("are, of rows left joined, those of a row on the left that no row on the right holds the same as", async () => {
      const store = newStore();
      const [matched, alone] = [parcelOf({ at: 1 }), parcelOf({ at: 9 })];
      await hold(store, matched, alone, cardOf({ at: 1 }));
      const unmatched = parcels.rowsLeftJoinedWhere(cards, (sides) => [sides.same("at", "at")]).rowsLacking("right");
      expect(linksOf(await readRows(queryableOn(store).readsOf(await store.readHead()), unmatched))).toEqual([
        leftJoinedRowOf(alone).link,
      ]);
    });
  });

  describe("a row that links to a row given of others", () => {
    const blobRows = heldBlobs.blobRows();

    async function readsOfParcel() {
      const store = newStore();
      const sent = parcelOf({ at: 1 });
      await hold(store, sent);
      return { sent, reads: new QueryableSnapshot(queryableOn(store), await store.readHead()) };
    }

    it("reads that row as the query gives it", async () => {
      const { reads } = await readsOfParcel();
      const linkRows = await readRows(reads, blobRows.linkRows());
      const linked = await Promise.all(
        linkRows.map(async (row) => new DataObject(await row.readLinkedObject(row.data.link.link), heldBlobSchema)),
      );
      const dataByLink = (rows: readonly DataObject[]) => new Map(rows.map(({ link, data }) => [link, data]));
      expect(linked).not.toHaveLength(0);
      expect(dataByLink(linked)).toEqual(dataByLink(await readRows(reads, blobRows)));
    });

    it("reads that row where the rows are read in order", async () => {
      const { reads } = await readsOfParcel();
      const linkRows = await reads.rowsInOrderOf(blobRows.linkRows().orderedBy(ascending("link")));
      const linked = await Promise.all(
        linkRows.map(async (row) => new DataObject(await row.readLinkedObject(row.data.link.link), heldBlobSchema)),
      );
      expect(linked).not.toHaveLength(0);
      expect(linksOf(linked)).toEqual(linkRows.map(({ data }) => data.link.link));
    });

    it("reads what that row links to in turn, a row given of others or a blob held", async () => {
      const { sent, reads } = await readsOfParcel();
      const rows = await readRows(reads, blobRows.linkRows().linkRows());
      const blobsLedTo = await Promise.all(
        rows.map(async (row) => {
          const linkRow = new DataObject(await row.readLinkedObject(row.data.link.link), linkSchema());
          const blobRow = new DataObject(await linkRow.readLinkedObject(linkRow.data.link.link), heldBlobSchema);
          return blobRow.readLinkedBlob(blobRow.data.blob.link);
        }),
      );
      expect(sortedLinksOf(blobsLedTo)).toEqual(await sortedLinksOfClosures([sent]));
    });

    it("reads what it is joined of, a row given of others and an object held", async () => {
      const { sent, reads } = await readsOfParcel();
      const [joined] = await readRows(reads, blobRows.rowsJoinedAt("blob", parcels));
      assert.exists(joined);
      expect((await joined.readLinkedObject(joined.data.left.link)).link).toBe(joined.data.left.link);
      expect((await joined.readLinkedObject(joined.data.right.link)).link).toBe(sent.link);
    });

    it("reads its closure, where it is joined of a row given of others and an object held", async () => {
      const { sent, reads } = await readsOfParcel();
      const [joined] = await readRows(reads, blobRows.rowsJoinedAt("blob", parcels));
      assert.exists(joined);
      const { blobs } = await Closure.readFrom(joined);
      expect([...blobs.keys()]).toEqual(expect.arrayContaining([joined.data.left.link, sent.link, here.link]));
    });

    const links = blobRows.linkRows();
    const orderedLinks = links.orderedBy(ascending("link"));
    const rowsLinkingToBlobRows: readonly [string, (target: Link<unknown>) => RowQuery<typeof links.rowSchema>][] = [
      ["read again as rows of their schema", () => links.rowsOf(links.rowSchema)],
      ["put together with the same rows read again", () => links.union(links.rowsOf(links.rowSchema))],
      [
        "kept of those that ordered rows link to",
        (target) => orderedLinks.collectionLinkedAt("row", links.memberType).rowsWhere("link", target),
      ],
      [
        "taken of what ordered rows link to",
        () => orderedLinks.rowsTaking(links.rowSchema, (taking) => [taking.fieldAt("link", "row", "link")]),
      ],
      ["given of each group", () => blobRows.groupedBy("size").rowsOfEachGroup((group) => group.linkRows())],
    ];

    it.for(rowsLinkingToBlobRows)(
      "reads that row and its closure, where the rows are %s",
      async ([, rowsLinkingTo]) => {
        const { reads } = await readsOfParcel();
        const blobRowsRead = await readRows(reads, blobRows);
        const [target] = blobRowsRead;
        assert.exists(target);
        const rows = await readRows(reads, rowsLinkingTo(target.link));
        expect(rows).not.toHaveLength(0);
        for (const row of rows) {
          const linked = new DataObject(await row.readLinkedObject(row.data.link.link), heldBlobSchema);
          expect(linked.data).toEqual(blobRowsRead.find(({ link }) => link === linked.link)?.data);
          const { blobs } = await Closure.readFrom(row);
          expect([...blobs.keys()]).toEqual(expect.arrayContaining([linked.link, linked.data.blob.link]));
        }
      },
    );

    it("reads the row on the right of a left join, which is a row given of others", async () => {
      const { reads } = await readsOfParcel();
      const joined = blobRows.rowsLeftJoinedWhere(heldBlobs.linkRows(), (sides) => [sides.same("blob", "link")]);
      const rows = await readRows(reads, joined);
      expect(rows).not.toHaveLength(0);
      for (const row of rows) {
        assert.exists(row.data.right);
        const right = new DataObject(await row.readLinkedObject(row.data.right.link), linkSchema());
        expect(right.data.link.link).toBe(
          new DataObject(await row.readLinkedObject(row.data.left.link), heldBlobSchema).data.blob.link,
        );
        expect((await Closure.readFrom(row)).blobs.has(right.link)).toBe(true);
      }
    });

    it("is read of an object that links to it after a row of a left join whose right is left out", async () => {
      const store = newStore();
      await hold(store, parcelOf({ at: 1 }), parcelOf({ at: 2 }));
      const reads = queryableOn(store).readsOf(await store.readHead());
      const unmatched = parcels.rowsLeftJoinedWhere(parcels.rowsWhere("note", "none holds this"), (sides) => [
        sides.same("at", "at"),
      ]);
      const rows = await readRows(reads, unmatched);
      expect(rows.map(({ data }) => data.right)).toEqual([undefined, undefined]);
      const page = encodeObject(schema("Page", { rows: array(link()) }), {
        rows,
      });
      const rowsRead = await Promise.all(
        page.data.rows.map(async ({ link }) => new DataObject(await page.readLinkedObject(link), unmatched.rowSchema)),
      );
      expect(rowsRead.map(({ data }) => data)).toEqual(rows.map(({ data }) => data));
      expect([...(await Closure.readFrom(page)).blobs.keys()]).toEqual(
        expect.arrayContaining(rows.flatMap((row) => [row.link, row.data.left.link])),
      );
    });
  });

  describe("rows declared at a link", () => {
    const [far, fragile, weightless] = [
      parcelOf({ at: 300, weight: 2, to: there }),
      parcelOf({ at: 5, weight: 2, note: "fragile" }),
      parcelOf({ at: 7 }),
    ];
    const written = [
      far,
      fragile,
      weightless,
      receiptOf(far, 300),
      receiptOf(fragile, 9),
      routeOf("north", [here, there], [here]),
    ];

    async function readsOfWritten() {
      const store = newStore();
      await hold(store, ...written);
      return queryableOn(store, new FunctionTable([labelsOfParcel])).readsOf(await store.readHead());
    }

    it("give the same row links and counts as the original declarations in another store", async () => {
      const [reads, readsOfDeclared, declarations] = [await readsOfWritten(), await readsOfWritten(), newStore()];
      async function expectReadAsDeclared(query: Query) {
        const { object } = query.node;
        await declarations.commit({ roots: [object], at: 0 });
        const snapshot = await declarations.readHead();
        const declared = await readQuery(await snapshot.readObject(object.link));
        expect(declared.node.object.link).toBe(object.link);
        const membersOf = async (readsOfStore: InputReads, members: Query) =>
          (await readRows(readsOfStore, members.linkRows())).map(({ data }) => data.link.link).toSorted();
        const given = await membersOf(reads, query);
        expect(given).not.toHaveLength(0);
        expect(await membersOf(readsOfDeclared, declared)).toEqual(given);
        expect(await readsOfDeclared.bind(declared).readRootCount()).toBe(given.length);
      }

      await expectReadAsDeclared(heldBlobs);
      await expectReadAsDeclared(heldBlobs.blobRows());
      await expectReadAsDeclared(roots);
      await expectReadAsDeclared(parcels);
      await expectReadAsDeclared(labels);
      await expectReadAsDeclared(heldObjects);
      await expectReadAsDeclared(parcels.rowsWhere("to", toThere.link));
      await expectReadAsDeclared(parcels.rowsWithin("at", 0, 100));
      await expectReadAsDeclared(parcels.rowsAtMost("weight", "at"));
      await expectReadAsDeclared(parcels.rowsLacking("weight"));
      await expectReadAsDeclared(parcels.rowsWhere("to", toThere.link).union(parcels.rowsLacking("weight")));
      await expectReadAsDeclared(destinations);
      await expectReadAsDeclared(receipts.rowsJoinedAt("parcel", parcels));
      await expectReadAsDeclared(receipts.rowsJoinedAtLinksOf("parcel"));
      await expectReadAsDeclared(receipts.rowsJoinedAtClosureOf("parcel"));
      await expectReadAsDeclared(receipts.rowsJoinedWhere(parcels, (sides) => [sides.same("at", "at")]));
      await expectReadAsDeclared(receipts.rowsLeftJoinedWhere(parcels, (sides) => [sides.same("at", "at")]));
      await expectReadAsDeclared(parcels.orderedBy(descending("at"), ascending("note")));
      await expectReadAsDeclared(routes.rowsUnnestedAt("stops"));
      await expectReadAsDeclared(
        parcels.groupedBy("to").rowsOfEachGroup((group) => group.orderedBy(ascending("at")).rowsWithin("index", 0, 1)),
      );
    });
  });
}
