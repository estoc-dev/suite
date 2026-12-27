import { type Blob, blobAt, Closure, decodeBlob, encodeObject, type Link, Reference, schemaRoot } from "@estoc/object";
import { integer, link, schema } from "@estoc/schema";
import { BlobsBackend, type Snapshot, type SqliteStore, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { assert, describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  blobType,
  committedBlobs,
  committedRootSchema,
  committedRoots,
  heldBlobs,
  inputOf,
  MemberQueryable,
  MemberReads,
  readCommittedRoots,
  roots,
  rowType,
  type SnapshotReads,
} from "../src/index.ts";
import { readRows } from "./read-rows.ts";
import { describeRowsReadOf } from "./rows-read.ts";

describeRowsReadOf((store, functions) => new MemberQueryable(store, functions));

const pointer = schema("Pointer", { to: link() });
const card = schema("Card", { at: integer() });
const pointerTo = (linked: Blob) => encodeObject(pointer, { to: Reference.fromBlob(linked) });

const plain = decodeBlob(new TextEncoder().encode("plain"));
const inner = pointerTo(plain);
const outer = pointerTo(inner);
const apart = encodeObject(card, { at: 2 });

type Told = readonly [link: Link<unknown>, revision: number];

const sorted = (told: Iterable<Told>) => [...told].toSorted(([one], [other]) => (one < other ? -1 : 1));

const sortedLinksOf = (blobs: Iterable<Blob>) => Array.from(blobs, ({ link }) => link).toSorted();

async function storeGiven(...batches: readonly (readonly (typeof outer | typeof apart)[])[]): Promise<SqliteStore> {
  const store = new Store(new BlobsBackend(memoryDatabase()));
  for (const batch of batches) await store.commit({ roots: batch });
  return store;
}

const readRootRows = async (snapshot: Snapshot) => [
  ...(await (await readCommittedRoots(snapshot)).readRoots()).members.values(),
];

const readsOf = async (store: SqliteStore): Promise<SnapshotReads> =>
  new MemberQueryable(store).readsAt(await store.snapshot());

const rootsTold = async (reads: SnapshotReads) =>
  sorted((await readRows(reads, committedRoots)).map(({ data }): Told => [data.root.link, data.revision]));

const blobsTold = async (reads: SnapshotReads) =>
  sorted((await readRows(reads, committedBlobs)).map(({ data }): Told => [data.blob.link, data.revision]));

describe("the roots of a snapshot, read as the input of a query", () => {
  const given = () => storeGiven([outer], [inner], [apart]);

  it("are a row of Committed Root for each root beside the revision that made it one, which reaches the closure of its root", async () => {
    const rows = await readRootRows(await (await given()).snapshot());
    expect(sorted(rows.map(({ data }): Told => [data.root.link, data.revision]))).toEqual(
      sorted([
        [outer.link, 1],
        [inner.link, 2],
        [apart.link, 3],
      ]),
    );
    const rowOfOuter = rows.find(({ data }) => data.root.link === outer.link);
    assert.exists(rowOfOuter);
    const closure = await Closure.readFrom(rowOfOuter);
    expect(sortedLinksOf(closure.blobs.values())).toEqual(
      sortedLinksOf([rowOfOuter, committedRootSchema, schemaRoot, outer, inner, plain, pointer]),
    );
  });

  it("hold as their blobs the rows, the closure of the schema of the rows and each blob that the snapshot holds", async () => {
    const snapshot = await (await given()).snapshot();
    const { members } = await (await readCommittedRoots(snapshot)).readBlobs();
    expect(sortedLinksOf(members.values())).toEqual(
      sortedLinksOf([
        ...(await readRootRows(snapshot)),
        ...[committedRootSchema, schemaRoot, outer, inner, plain, pointer, apart, card],
      ]),
    );
  });

  it("give for a link each row and the schema of the rows, where the store holds neither", async () => {
    const snapshot = await (await given()).snapshot();
    const committedRoots = await readCommittedRoots(snapshot);
    for (const { link } of [...(await readRootRows(snapshot)), committedRootSchema]) {
      expect(await blobAt(committedRoots, link)).toBeDefined();
      expect(await snapshot.get(link)).toBeUndefined();
    }
  });

  it.for([
    ["a root", outer, outer],
    ["a plain blob in the closure of a root", outer, plain],
    ["the schema of schemas, which the schema of the rows links to as well", outer, schemaRoot],
    ["the schema of the rows, which a root links to", pointerTo(committedRootSchema), committedRootSchema],
  ] as const)("are read of no store that has lost %s", async ([, root, lost]) => {
    const store = await storeGiven([root]);
    runOn(store.connection, sql`DELETE FROM blobs WHERE link = ${lost.link}`);
    await expect(readCommittedRoots(await store.snapshot())).rejects.toMatchObject({
      name: "AbsentBlob",
      link: lost.link,
    });
  });

  it("are the rows that the queryable gives as the roots committed, and link to its roots", async () => {
    const store = await given();
    const reads = await readsOf(store);
    expect(sortedLinksOf(await readRows(reads, committedRoots))).toEqual(
      sortedLinksOf(await readRootRows(await store.snapshot())),
    );
    expect(sortedLinksOf(await readRows(reads, roots.rowsOf(pointer)))).toEqual(sortedLinksOf([outer, inner]));
    expect(await reads.bind(roots).readRootCount()).toBe(3);
  });

  it("are one row at the first revision, and reach what the first root reaches alone", async () => {
    const store = await given();
    const reads = new MemberQueryable(store).readsAt(await store.snapshotAt(1));
    expect(await rootsTold(reads)).toEqual([[outer.link, 1]]);
    expect(await reads.bind(heldBlobs).readRootCount()).toBe(
      sortedLinksOf([outer, inner, plain, pointer, schemaRoot]).length,
    );
  });

  it("reach each blob since the least revision of the roots that reach it, though one of them is a root since later", async () => {
    const reads = await readsOf(await given());
    expect(await blobsTold(reads)).toEqual(
      sorted([
        [outer.link, 1],
        [inner.link, 1],
        [plain.link, 1],
        [pointer.link, 1],
        [schemaRoot.link, 1],
        [apart.link, 3],
        [card.link, 3],
      ]),
    );
    expect(new Map(await rootsTold(reads)).get(inner.link)).toBe(2);
  });
});

describe("two stores given the same roots, one after the other and the other way round", () => {
  const sides = async () =>
    [await readsOf(await storeGiven([outer], [inner])), await readsOf(await storeGiven([inner], [outer]))] as const;

  it("give the same of what is read of their roots", async () => {
    const [one, other] = await sides();
    const linksReadOf = async (reads: SnapshotReads) => [
      sortedLinksOf(await readRows(reads, roots.rowsOf(pointer))),
      sortedLinksOf(await readRows(reads, heldBlobs.rowsOf(pointer))),
      sortedLinksOf(await readRows(reads, heldBlobs.blobRows())),
      await reads.bind(heldBlobs).readRootCount(),
    ];
    expect(await linksReadOf(one)).toEqual(await linksReadOf(other));
  });

  it("give other rows of the roots committed, and of the blobs beside the revision that first reached them", async () => {
    const [one, other] = await sides();
    expect(new Map(await rootsTold(one))).toEqual(
      new Map([
        [outer.link, 1],
        [inner.link, 2],
      ]),
    );
    expect(new Map(await rootsTold(other))).toEqual(
      new Map([
        [inner.link, 1],
        [outer.link, 2],
      ]),
    );
    expect(new Map(await blobsTold(one)).get(outer.link)).toBe(1);
    expect(new Map(await blobsTold(other)).get(outer.link)).toBe(2);
    expect(new Map(await blobsTold(one)).get(inner.link)).toBe(1);
    expect(new Map(await blobsTold(other)).get(inner.link)).toBe(1);
  });
});

describe("a query that reads its input as more than the roots of a snapshot are told to be", () => {
  const rootsOfCards = inputOf(rowType(committedRootSchema, (links) => [links.at("root", rowType(card))]));
  const refusal = "a query is given an input of members that are not of a type it reads its input as";

  it("is refused, whether the snapshot holds a root or none", async () => {
    for (const store of [await storeGiven(), await storeGiven([apart]), await storeGiven([outer])]) {
      const reads = await readsOf(store);
      expect(() => reads.bind(rootsOfCards)).toThrow(refusal);
      expect(() => reads.bind(rootsOfCards.collectionLinkedAt("root", rowType(card)))).toThrow(refusal);
      expect(() => reads.bind(inputOf(blobType).union(rootsOfCards))).toThrow(refusal);
    }
  });

  it("is read of what another query gives of that snapshot, where those members are of that type", async () => {
    const reads = await readsOf(await storeGiven([apart], [outer]));
    const readsOfCards = new MemberReads(reads.bind(roots.rowsOf(card)));
    expect(sortedLinksOf(await readRows(readsOfCards, inputOf(rowType(card))))).toEqual([apart.link]);
    expect(await reads.bind(inputOf(rowType(committedRootSchema))).readRootCount()).toBe(2);
  });
});

describe("a queryable of members", () => {
  it("reads no snapshot of another store than its own", async () => {
    const [store, another] = [await storeGiven([outer]), await storeGiven([outer])];
    const snapshotOfAnother = await another.snapshot();
    expect(() => new MemberQueryable(store).readsAt(snapshotOfAnother)).toThrow(
      "the snapshot is of another store than the one this queryable reads",
    );
  });
});
