import {
  type App,
  type Client,
  listedAction,
  listOf,
  receiveBundleFile,
  receiveCollectionFile,
  writeCollection,
  writeReceipt,
} from "@estoc/app";
import { collectionSchema, computeCollectionName } from "@estoc/collection";
import { identitySchema } from "@estoc/identity";
import { type Blob, DataObject, decodeBlob, encodeObject, setOf, type TaggedObject } from "@estoc/object";
import type { Query, Queryable } from "@estoc/query";
import {
  blobsReceivedFrom,
  collectionsReceivedFrom,
  type ReceiptObject,
  receiptSchema,
  receiptsReceivedFrom,
  recordedWrittenObjects,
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

const collectionsFromAliceList = listOf(collectionsReceivedFrom(alice.link), "Collections from Alice", []);

const handoffApp: App = {
  ...notesApp,
  lists: [...notesApp.lists, collectionsFromAliceList],
  actions: [
    ...notesApp.actions,
    listedAction(writeCollection),
    listedAction(receiveCollectionFile),
    listedAction(writeReceipt),
    listedAction(receiveBundleFile),
  ],
};

function storeWithPage() {
  const queryable = emptyQueryable();
  return { queryable, page: clientOf(queryable, handoffApp) };
}

const readCurrentNoteVersions = async (page: Client) => (await (await page.snapshot()).pageOf(notesList, 0)).rows;

async function writeCollectionOf(roots: Iterable<Blob>, page: Client): Promise<TaggedObject> {
  const { result } = await page.perform(writeCollection, { roots: setOf(roots) });
  return result.readLinkedObject(result.data.collection.link);
}

const writeCollectionAndReadFile = async (roots: Iterable<Blob>, page: Client) =>
  page.bundleFileOf(await writeCollectionOf(roots, page));

async function readTextsOver(queryable: Queryable, roots: Query): Promise<string[]> {
  const readsOfHead = queryable.readsOf(await queryable.store.readHead());
  const versions = await readRows(queryable.readsOf(readsOfHead.bind(roots)), currentNoteVersions);
  return versions.map(({ data }) => data.text).sort();
}

const readTextsReceivedFromAlice = (queryable: Queryable) =>
  readTextsOver(queryable, blobsReceivedFrom(alice.link).objects());

async function writeReceiptOfCollectionFromAlice(page: Client): Promise<ReceiptObject> {
  const { rows } = await (await page.snapshot()).pageOf(collectionsFromAliceList, 0);
  const [collection] = rows;
  if (collection === undefined || rows.length > 1) throw new Error("Alice handed over no one Collection");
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

  vi.setSystemTime(4_000);
  await aliceStore.page.perform(writeNote, { text: "bread" });
  const [milk] = chosenVersions.filter(({ data }) => data.text === "milk");
  if (milk === undefined) throw new Error("Alice chose no note of milk");
  await aliceStore.page.perform(reviseNote, {
    note: await milk.readLinkedBlob(milk.data.note.link),
    text: "milk, oats",
  });

  vi.setSystemTime(5_000);
  await bobStore.page.perform(receiveCollectionFile, {
    file: await aliceStore.page.bundleFileOf(collection),
    from: alice,
  });
  return { aliceStore, bobStore, chosenVersions, collection };
}

describe("the notes that Alice chose of one reading and handed to Bob as the file of their Collection", () => {
  it("are the roots of the one Collection that her store records as written, though it lists other notes since", async () => {
    const { aliceStore, chosenVersions, collection } = await handNotesOfAliceToBob();

    expect(await readLinks(aliceStore.queryable, recordedWrittenObjects.blobsLinkedAt("object"))).toEqual([
      collection.link,
    ]);
    expect(new DataObject(collection, collectionSchema).data.roots.map(({ link }) => link).sort()).toEqual(
      chosenVersions.map(({ link }) => link).sort(),
    );
    expect((await readCurrentNoteVersions(aliceStore.page)).map(({ data }) => data.text).sort()).toEqual([
      "bread",
      "eggs",
      "milk, oats",
    ]);
  });

  it("are the notes that Bob reads among what he received from her, in the one Collection he received", async () => {
    const { bobStore, collection } = await handNotesOfAliceToBob();

    expect(await readLinks(bobStore.queryable, collectionsReceivedFrom(alice.link))).toEqual([collection.link]);
    expect(await readTextsReceivedFromAlice(bobStore.queryable)).toEqual(["eggs", "milk"]);
    expect(await readCurrentNoteVersions(bobStore.page)).toEqual([]);
  });

  it("are read the same after Bob takes the same file again, then the file of the same notes chosen in another order, then a file of each note alone", async () => {
    const { aliceStore, bobStore, chosenVersions, collection } = await handNotesOfAliceToBob();
    const takeFromAlice = (file: Uint8Array) => bobStore.page.perform(receiveCollectionFile, { file, from: alice });

    await takeFromAlice(await aliceStore.page.bundleFileOf(collection));
    await takeFromAlice(await writeCollectionAndReadFile(chosenVersions.toReversed(), aliceStore.page));
    expect(await readLinks(bobStore.queryable, collectionsReceivedFrom(alice.link))).toEqual([collection.link]);
    expect(await readTextsReceivedFromAlice(bobStore.queryable)).toEqual(["eggs", "milk"]);

    for (const version of chosenVersions) {
      await takeFromAlice(await writeCollectionAndReadFile([version], aliceStore.page));
    }
    expect(await readLinks(bobStore.queryable, collectionsReceivedFrom(alice.link))).toEqual(
      [collection.link, ...chosenVersions.map(({ link }) => computeCollectionName([link]))].sort(),
    );
    expect(await readTextsReceivedFromAlice(bobStore.queryable)).toEqual(["eggs", "milk"]);
  });
});

describe("the Receipt that Bob wrote of the Collection that he lists as received from Alice", () => {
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

  it("is read by Alice among what she received from Bob only once she takes its file from him, and is then of the one Collection that her store records as written", async () => {
    const { aliceStore, collection, receipt, file } = await handNotesAndWriteReceipt();
    expect(await readCollectionsWithReceiptFromBob(aliceStore.queryable)).toEqual([]);

    await aliceStore.page.perform(receiveBundleFile, { file, from: bob });
    expect(await readLinks(aliceStore.queryable, receiptsReceivedFrom(bob.link))).toEqual([receipt.link]);
    expect(await readCollectionsWithReceiptFromBob(aliceStore.queryable)).toEqual([collection.link]);
    expect(await readLinks(aliceStore.queryable, recordedWrittenObjects.blobsLinkedAt("object"))).toEqual([
      collection.link,
    ]);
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
