import {
  type App,
  type Client,
  listedAction,
  listOf,
  receiveBundleFile,
  writeCollection,
  writeObjectBatch,
  writeReceipt,
} from "@estoc/app";
import { type CollectionObject, collectionSchema } from "@estoc/collection";
import { identitySchema } from "@estoc/identity";
import { type Blob, DataObject, decodeBlob, encodeObject, setOf } from "@estoc/object";
import type { Query, Queryable } from "@estoc/query";
import {
  type ObjectBatchObject,
  objectBatchesReceivedFrom,
  objectBatchSchema,
  type ReceiptObject,
  receiptSchema,
  receiptsReceivedFrom,
  recordedWrittenObjects,
  rootsReceivedFrom,
} from "@estoc/task";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { clientOf, emptyQueryable } from "../../app/test/fixtures.ts";
import { readLinks } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { notesApp, notesList } from "../src/app.ts";
import { currentNoteVersions, reviseNote, writeNote } from "../src/index.ts";

const encodeIdentity = (key: string) =>
  encodeObject(identitySchema, { key: decodeBlob(new TextEncoder().encode(key)) });
const [alice, bob] = [encodeIdentity("the key of Alice"), encodeIdentity("the key of Bob")];

const objectBatchesFromAliceList = listOf(objectBatchesReceivedFrom(alice.link), "Object Batches from Alice", []);

const handoffApp: App = {
  ...notesApp,
  lists: [...notesApp.lists, objectBatchesFromAliceList],
  actions: [
    ...notesApp.actions,
    listedAction(writeCollection),
    listedAction(writeObjectBatch),
    listedAction(receiveBundleFile),
    listedAction(writeReceipt),
  ],
};

function storeWithPage() {
  const queryable = emptyQueryable();
  return { queryable, page: clientOf(queryable, handoffApp) };
}

const readCurrentNoteVersions = async (page: Client) => (await (await page.snapshot()).pageOf(notesList, 0)).rows;

async function writeCollectionOf(roots: Iterable<Blob>, page: Client): Promise<CollectionObject> {
  const { result } = await page.perform(writeCollection, { roots: setOf(roots) });
  return new DataObject(await result.readLinkedObject(result.data.collection.link), collectionSchema);
}

async function writeObjectBatchOf(collection: CollectionObject, page: Client): Promise<ObjectBatchObject> {
  const { result } = await page.perform(writeObjectBatch, { collection });
  return new DataObject(await result.readLinkedObject(result.data.objectBatch.link), objectBatchSchema);
}

async function readTextsOver(queryable: Queryable, roots: Query): Promise<string[]> {
  const readsOfHead = queryable.readsOf(await queryable.store.readHead());
  const versions = await readRows(queryable.readsOf(readsOfHead.bind(roots)), currentNoteVersions);
  return versions.map(({ data }) => data.text).sort();
}

const readTextsFromAlice = (queryable: Queryable) => readTextsOver(queryable, rootsReceivedFrom(alice.link).objects());

async function writeReceiptOfCollectionFromAlice(page: Client): Promise<ReceiptObject> {
  const { rows } = await (await page.snapshot()).pageOf(objectBatchesFromAliceList, 0);
  const [objectBatch] = rows;
  if (objectBatch === undefined || rows.length > 1) throw new Error("Alice handed over no one Object Batch");
  const collection = await objectBatch.readLinkedBlob(objectBatch.data.collection.link);
  const { result } = await page.perform(writeReceipt, { collection });
  return new DataObject(await result.readLinkedObject(result.data.receipt.link), receiptSchema);
}

const readCollectionsWithReceiptFromBob = (queryable: Queryable) =>
  readLinks(queryable, receiptsReceivedFrom(bob.link).blobsLinkedAt("collection"));

async function handNotesOfAliceToBob() {
  vi.useFakeTimers({ now: 1_000, toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const [aliceStore, bobStore] = [storeWithPage(), storeWithPage()];

  await aliceStore.page.perform(writeNote, { text: "milk" });
  vi.setSystemTime(2_000);
  await aliceStore.page.perform(writeNote, { text: "eggs" });
  const chosenVersions = await readCurrentNoteVersions(aliceStore.page);
  vi.setSystemTime(3_000);
  const collection = await writeCollectionOf(chosenVersions, aliceStore.page);
  const objectBatch = await writeObjectBatchOf(collection, aliceStore.page);

  vi.setSystemTime(4_000);
  await aliceStore.page.perform(writeNote, { text: "bread" });
  const [milk] = chosenVersions.filter(({ data }) => data.text === "milk");
  if (milk === undefined) throw new Error("Alice chose no note of milk");
  await aliceStore.page.perform(reviseNote, {
    note: await milk.readLinkedBlob(milk.data.note.link),
    text: "milk, oats",
  });

  vi.setSystemTime(5_000);
  await bobStore.page.perform(receiveBundleFile, {
    file: await aliceStore.page.bundleFileOf(objectBatch),
    from: alice,
  });
  return { aliceStore, bobStore, chosenVersions, collection, objectBatch };
}

describe("the notes that Alice chose of one reading and handed to Bob as the file of an Object Batch", () => {
  it("are the roots of the Collection of the Object Batch, both of which her store records as written, though it lists other notes since", async () => {
    const { aliceStore, chosenVersions, collection, objectBatch } = await handNotesOfAliceToBob();

    expect(await readLinks(aliceStore.queryable, recordedWrittenObjects.blobsLinkedAt("object"))).toEqual(
      [collection.link, objectBatch.link].sort(),
    );
    expect(objectBatch.data.collection.link).toBe(collection.link);
    expect(collection.data.roots.map(({ link }) => link).sort()).toEqual(chosenVersions.map(({ link }) => link).sort());
    expect((await readCurrentNoteVersions(aliceStore.page)).map(({ data }) => data.text).sort()).toEqual([
      "bread",
      "eggs",
      "milk, oats",
    ]);
  });

  it("are the notes that Bob reads among what he received from her, and not among those of his own", async () => {
    const { bobStore, chosenVersions, objectBatch } = await handNotesOfAliceToBob();

    expect(await readLinks(bobStore.queryable, rootsReceivedFrom(alice.link))).toEqual(
      [objectBatch, ...chosenVersions].map(({ link }) => link).sort(),
    );
    expect(await readTextsFromAlice(bobStore.queryable)).toEqual(["eggs", "milk"]);
    expect(await readCurrentNoteVersions(bobStore.page)).toEqual([]);
  });

  it("are read the same after Bob takes the same file again, then the file of the same notes chosen in another order, then the file of a separate Object Batch of each note version", async () => {
    const { aliceStore, bobStore, chosenVersions, objectBatch } = await handNotesOfAliceToBob();
    const takeFromAlice = async (taken: ObjectBatchObject) =>
      bobStore.page.perform(receiveBundleFile, { file: await aliceStore.page.bundleFileOf(taken), from: alice });
    const writeObjectBatchOfVersions = async (versions: Iterable<Blob>) =>
      writeObjectBatchOf(await writeCollectionOf(versions, aliceStore.page), aliceStore.page);

    await takeFromAlice(objectBatch);
    await takeFromAlice(await writeObjectBatchOfVersions(chosenVersions.toReversed()));
    expect(await readLinks(bobStore.queryable, objectBatchesReceivedFrom(alice.link))).toEqual([objectBatch.link]);
    expect(await readTextsFromAlice(bobStore.queryable)).toEqual(["eggs", "milk"]);

    const objectBatchesOfOne = await Array.fromAsync(chosenVersions, (version) =>
      writeObjectBatchOfVersions([version]),
    );
    for (const objectBatchOfOne of objectBatchesOfOne) await takeFromAlice(objectBatchOfOne);
    expect(await readLinks(bobStore.queryable, objectBatchesReceivedFrom(alice.link))).toEqual(
      [objectBatch, ...objectBatchesOfOne].map(({ link }) => link).sort(),
    );
    expect(await readTextsFromAlice(bobStore.queryable)).toEqual(["eggs", "milk"]);
  });
});

describe("the Receipt that Bob wrote of the Collection of the Object Batch that he lists as received from Alice", () => {
  async function handNotesAndWriteReceipt() {
    const stores = await handNotesOfAliceToBob();
    vi.setSystemTime(6_000);
    const receipt = await writeReceiptOfCollectionFromAlice(stores.bobStore.page);
    vi.setSystemTime(7_000);
    return { ...stores, receipt, file: await stores.bobStore.page.bundleFileOf(receipt) };
  }

  it("is of the Collection that she wrote, and his store records it as written and not as received from anyone", async () => {
    const { bobStore, collection, receipt } = await handNotesAndWriteReceipt();

    expect(receipt.data.collection.link).toBe(collection.link);
    expect(await readLinks(bobStore.queryable, recordedWrittenObjects.blobsLinkedAt("object"))).toEqual([receipt.link]);
    expect(await readLinks(bobStore.queryable, receiptsReceivedFrom(bob.link))).toEqual([]);
    expect(await readLinks(bobStore.queryable, receiptsReceivedFrom(alice.link))).toEqual([]);
  });

  it("is read by Alice among what she received from Bob only once she takes its file from him, and is then of the Collection that her store records as written", async () => {
    const { aliceStore, collection, objectBatch, receipt, file } = await handNotesAndWriteReceipt();
    expect(await readCollectionsWithReceiptFromBob(aliceStore.queryable)).toEqual([]);

    await aliceStore.page.perform(receiveBundleFile, { file, from: bob });
    expect(await readLinks(aliceStore.queryable, receiptsReceivedFrom(bob.link))).toEqual([receipt.link]);
    expect(await readCollectionsWithReceiptFromBob(aliceStore.queryable)).toEqual([collection.link]);
    expect(await readLinks(aliceStore.queryable, recordedWrittenObjects.blobsLinkedAt("object"))).toEqual(
      [collection.link, objectBatch.link].sort(),
    );
    expect((await readCurrentNoteVersions(aliceStore.page)).map(({ data }) => data.text).sort()).toEqual([
      "bread",
      "eggs",
      "milk, oats",
    ]);
  });

  it("is not read by Alice among what she received from Bob where she takes its file and names no one that handed it over", async () => {
    const { aliceStore, receipt, file } = await handNotesAndWriteReceipt();

    await aliceStore.page.perform(receiveBundleFile, { file });
    expect(await aliceStore.queryable.store.get(receipt.link)).toMatchObject({ bytes: receipt.bytes });
    expect(await readCollectionsWithReceiptFromBob(aliceStore.queryable)).toEqual([]);
  });
});
