import { type App, type Client, listedAction, receiveCollectionFile, writeCollection } from "@estoc/app";
import { collectionSchema } from "@estoc/collection";
import { identitySchema } from "@estoc/identity";
import { type Blob, DataObject, decodeBlob, encodeObject, setOf, type TaggedObject } from "@estoc/object";
import type { Query, Queryable } from "@estoc/query";
import { blobsReceivedFrom, collectionsReceivedFrom, recordedWrittenObjects } from "@estoc/task";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { clientOf, emptyQueryable } from "../../app/test/fixtures.ts";
import { readLinks } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { notesApp, notesList } from "../src/app.ts";
import { currentNoteVersions, reviseNote, writeNote } from "../src/index.ts";

const handoffApp: App = {
  ...notesApp,
  actions: [...notesApp.actions, listedAction(writeCollection), listedAction(receiveCollectionFile)],
};

const alice = encodeObject(identitySchema, { key: decodeBlob(new TextEncoder().encode("the key of Alice")) });

function storeWithPage() {
  const queryable = emptyQueryable();
  return { queryable, page: clientOf(queryable, handoffApp) };
}

const readCurrentNoteVersions = async (page: Client) => (await (await page.snapshot()).pageOf(notesList, 0)).rows;

async function writeCollectionOf(roots: Iterable<Blob>, page: Client): Promise<TaggedObject> {
  const { result } = await page.perform(writeCollection, { roots: setOf(roots) });
  return result.readLinkedObject(result.data.collection.link);
}

const readFileOfCollectionOf = async (roots: Iterable<Blob>, page: Client) =>
  page.bundleFileOf(await writeCollectionOf(roots, page));

async function readTextsOver(queryable: Queryable, roots: Query): Promise<string[]> {
  const readsOfHead = queryable.readsOf(await queryable.store.readHead());
  const versions = await readRows(queryable.readsOf(readsOfHead.bind(roots)), currentNoteVersions);
  return versions.map(({ data }) => data.text).sort();
}

const readTextsReceivedFromAlice = (queryable: Queryable) =>
  readTextsOver(queryable, blobsReceivedFrom(alice.link).objects());

/**
 * why: Alice writes a note and revises one after she wrote the Collection and before she reads its file, so the
 * file is read of a store that lists other notes than the Collection holds.
 */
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
    await takeFromAlice(await readFileOfCollectionOf(chosenVersions.toReversed(), aliceStore.page));
    expect(await readLinks(bobStore.queryable, collectionsReceivedFrom(alice.link))).toEqual([collection.link]);
    expect(await readTextsReceivedFromAlice(bobStore.queryable)).toEqual(["eggs", "milk"]);

    for (const version of chosenVersions) await takeFromAlice(await readFileOfCollectionOf([version], aliceStore.page));
    expect(await readLinks(bobStore.queryable, collectionsReceivedFrom(alice.link))).toHaveLength(3);
    expect(await readTextsReceivedFromAlice(bobStore.queryable)).toEqual(["eggs", "milk"]);
  });
});
