import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { CollectionQueryable, FunctionTable, type Source } from "@estoc/collection";
import { type EncodedObject, encodeObject, type Link, LinkValue, linkOf } from "@estoc/object";
import { link, optional, schema, secretSchema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { arrivalFunctions, earliestArrivals, ReceiveBundleTask, writtenObjectsOf } from "../src/index.ts";
import { tasksAt } from "./tasks.ts";

const cardSchema = schema("Card", { name: string() });
const noteSchema = schema("Note", { text: string() });
const letterSchema = schema("Letter", { text: string(), from: link(), enclosedNote: optional(link()) });

const card = (name: string) => encodeObject(cardSchema, { name });
const note = (text: string) => encodeObject(noteSchema, { text });
const letter = (text: string, from: EncodedObject, enclosedNote?: EncodedObject) =>
  encodeObject(letterSchema, {
    text,
    from: new LinkValue(from.link),
    ...(enclosedNote === undefined ? {} : { enclosedNote: new LinkValue(enclosedNote.link) }),
  });

const blobsWith = (...objects: readonly EncodedObject[]) => [
  ...objects.map(({ bytes }) => bytes),
  ...cardSchema.blobs,
  ...noteSchema.blobs,
  ...letterSchema.blobs,
];

const functions = new FunctionTable(arrivalFunctions);
const snapshotOf = async (queryable: CollectionQueryable) => queryable.sourceAt(await queryable.store.snapshot());

async function timesIn(snapshot: Source, link: Link<unknown>): Promise<number[]> {
  const times: number[] = [];
  for (const { data } of await snapshot.rowsOf(earliestArrivals.rowsWhere("object", new LinkValue(link))))
    times.push(data.at);
  return times;
}

function sides() {
  const backend = new BlobsBackend(memoryDatabase());
  const queryable = new CollectionQueryable(new Store(backend), functions);
  return {
    queryable,
    snapshot: () => snapshotOf(queryable),
    async receive(at: number, root: EncodedObject, ...others: readonly EncodedObject[]) {
      const bundle = decodeBundle(encodeBundle(root.link, [root.bytes, ...blobsWith(...others)]));
      await tasksAt(queryable, at).run(new ReceiveBundleTask(bundle));
    },
    async record(at: number, root: EncodedObject, ...others: readonly EncodedObject[]) {
      await queryable.store.commit({ roots: [root.link], blobs: blobsWith(root, ...others) });
      await queryable.store.commit(writtenObjectsOf([root.link], at));
    },
  };
}

describe("when something came to a user's devices, by the records of a store", () => {
  it("is when its bundle came in, for the root of a bundle", async () => {
    const { receive, snapshot } = sides();
    const ada = card("Ada");
    const hello = letter("hello", ada);
    await receive(5, hello, ada);

    expect(await timesIn(await snapshot(), hello.link)).toEqual([5]);
  });

  it("is when the user wrote it, for a recorded object", async () => {
    const { record, snapshot } = sides();
    const ada = card("Ada");
    const hello = letter("hello", ada);
    await record(7, hello, ada);

    expect(await timesIn(await snapshot(), hello.link)).toEqual([7]);
  });

  it("is that of the root, for each blob in the closure of a root, the schemas among them", async () => {
    const { receive, record, snapshot } = sides();
    const [ada, ben, enclosedNote] = [card("Ada"), card("Ben"), note("see you soon")];
    await receive(5, letter("hello", ada, enclosedNote), ada, enclosedNote);
    await record(7, letter("hi", ben), ben);

    const snapshotOfBoth = await snapshot();
    expect(await timesIn(snapshotOfBoth, ada.link)).toEqual([5]);
    expect(await timesIn(snapshotOfBoth, enclosedNote.link)).toEqual([5]);
    expect(await timesIn(snapshotOfBoth, noteSchema.link)).toEqual([5]);
    expect(await timesIn(snapshotOfBoth, ben.link)).toEqual([7]);
  });

  it("is that of the root, for an object in a closure that holds a Secret as well", async () => {
    const { queryable, record, snapshot } = sides();
    const ada = card("Ada");
    const secret = encodeObject(secretSchema, { bytes: Uint8Array.of(7) });
    await queryable.store.commit({ roots: [secret.link], blobs: [secret.bytes, ...secretSchema.blobs] });
    await record(7, letter("the key is enclosed", ada, secret), ada);

    expect(await timesIn(await snapshot(), ada.link)).toEqual([7]);
  });

  it("is the earliest, for what several records have", async () => {
    const { receive, record, snapshot } = sides();
    const ada = card("Ada");
    const hello = letter("hello", ada);
    await receive(9, hello, ada);
    await record(4, letter("an earlier draft", ada), ada);
    await receive(6, hello, ada);

    const snapshotOfAll = await snapshot();
    expect(await timesIn(snapshotOfAll, hello.link)).toEqual([6]);
    expect(await timesIn(snapshotOfAll, ada.link)).toEqual([4]);
  });

  it("is that of the root, for a blob in its closure that is not an object", async () => {
    const { queryable, snapshot } = sides();
    const ada = card("Ada");
    const image = new TextEncoder().encode("an image");
    const hello = encodeObject(letterSchema, {
      text: "hello",
      from: new LinkValue(ada.link),
      enclosedNote: new LinkValue(linkOf(image)),
    });
    await queryable.store.commit({ roots: [hello.link], blobs: [image, ...blobsWith(hello, ada)] });
    await queryable.store.commit(writtenObjectsOf([hello.link], 7));

    expect(await timesIn(await snapshot(), linkOf(image))).toEqual([7]);
  });

  it("is nothing for what the store holds with no record of it", async () => {
    const { queryable, snapshot } = sides();
    const ada = card("Ada");
    await queryable.store.commit({ roots: [ada.link], blobs: blobsWith(ada) });

    expect(await timesIn(await snapshot(), ada.link)).toEqual([]);
  });

  it("is read of a snapshot while the store fails to count its blobs", async () => {
    let isCountable = true;
    const backend = new (class extends BlobsBackend {
      override async blobCount() {
        if (!isCountable) throw new Error("the count is gone");
        return super.blobCount();
      }
    })(memoryDatabase());
    const queryable = new CollectionQueryable(new Store(backend), functions);
    const ada = card("Ada");
    await queryable.store.commit({ roots: [ada.link], blobs: blobsWith(ada) });
    await queryable.store.commit(writtenObjectsOf([ada.link], 7));
    const snapshotBefore = await snapshotOf(queryable);
    isCountable = false;

    expect(await timesIn(snapshotBefore, ada.link)).toEqual([7]);
  });

  it("takes in what is recorded after, when read of a later snapshot", async () => {
    const { receive, snapshot } = sides();
    const [ada, ben] = [card("Ada"), card("Ben")];
    await receive(5, letter("hello", ada), ada);
    const before = await snapshot();
    await receive(8, letter("hi", ben), ben);

    expect(await timesIn(before, ben.link)).toEqual([]);
    expect(await timesIn(await snapshot(), ben.link)).toEqual([8]);
  });
});
