import { type Blob, Closure, decodeBlob, encodeObject, type Link, Reference, schemaRoot } from "@estoc/object";
import { integer, link, schema } from "@estoc/schema";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  committedBlobs,
  committedRoots,
  heldBlobs,
  MemberQueryable,
  readCommittedRoots,
  roots,
  type SnapshotReads,
} from "../src/index.ts";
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

const readsOf = async (store: SqliteStore): Promise<SnapshotReads> =>
  new MemberQueryable(store).readsAt(await store.snapshot());

const rootsTold = async (reads: SnapshotReads) =>
  sorted((await reads.rowsOf(committedRoots)).map(({ data }): Told => [data.root.link, data.revision]));

const blobsTold = async (reads: SnapshotReads) =>
  sorted((await reads.rowsOf(committedBlobs)).map(({ data }): Told => [data.blob.link, data.revision]));

describe("the roots of a snapshot, read as the input of a query", () => {
  const given = () => storeGiven([outer], [inner], [apart]);

  it("are a row of Committed Root for each root beside the revision that made it one, whose root reads its closure of the snapshot", async () => {
    const rows = await readCommittedRoots(await (await given()).snapshot());
    expect(sorted(rows.map(({ data }): Told => [data.root.link, data.revision]))).toEqual(
      sorted([
        [outer.link, 1],
        [inner.link, 2],
        [apart.link, 3],
      ]),
    );
    const rowOfOuter = rows.find(({ data }) => data.root.link === outer.link);
    const closure = await Closure.readFrom(rowOfOuter ?? outer);
    expect(sortedLinksOf(closure.blobs.values())).toEqual(
      expect.arrayContaining([outer.link, inner.link, plain.link, pointer.link]),
    );
  });

  it("are the rows that the queryable gives as the roots committed, and link to its roots", async () => {
    const store = await given();
    const reads = await readsOf(store);
    expect(sortedLinksOf(await reads.rowsOf(committedRoots))).toEqual(
      sortedLinksOf(await readCommittedRoots(await store.snapshot())),
    );
    expect(sortedLinksOf(await reads.rowsOf(roots.rowsOf(pointer)))).toEqual(sortedLinksOf([outer, inner]));
    expect(await reads.rowCountOf(roots)).toBe(3);
  });

  it("are one row at the first revision, and reach what the first root reaches alone", async () => {
    const store = await given();
    const reads = new MemberQueryable(store).readsAt(await store.snapshotAt(1));
    expect(await rootsTold(reads)).toEqual([[outer.link, 1]]);
    expect(await reads.rowCountOf(heldBlobs)).toBe(sortedLinksOf([outer, inner, plain, pointer, schemaRoot]).length);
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
      sortedLinksOf(await reads.rowsOf(roots.rowsOf(pointer))),
      sortedLinksOf(await reads.rowsOf(heldBlobs.rowsOf(pointer))),
      sortedLinksOf(await reads.rowsOf(heldBlobs.blobRows())),
      await reads.rowCountOf(heldBlobs),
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

describe("a queryable of members", () => {
  it("reads no snapshot of another store than its own", async () => {
    const [store, another] = [await storeGiven([outer]), await storeGiven([outer])];
    const snapshotOfAnother = await another.snapshot();
    expect(() => new MemberQueryable(store).readsAt(snapshotOfAnother)).toThrow(
      "the snapshot is of another store than the one this queryable reads",
    );
  });
});
