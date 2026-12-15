import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { Blob, type DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import { link, optional, schema, secretSchema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { earliestArrivals, ReceiveBundleTask, writtenObjectsOf } from "../src/index.ts";
import { tasksAt } from "./tasks.ts";

const cardSchema = schema("Card", { name: string() });
const noteSchema = schema("Note", { text: string() });
const letterSchema = schema("Letter", { text: string(), from: link(), enclosedNote: optional(link()) });

const card = (name: string) => encodeObject(cardSchema, { name });
const note = (text: string) => encodeObject(noteSchema, { text });
const letter = (text: string, from: DataObject, enclosedNote?: DataObject) =>
  encodeObject(letterSchema, {
    text,
    from: new LinkValue(from.link),
    ...(enclosedNote === undefined ? {} : { enclosedNote: new LinkValue(enclosedNote.link) }),
  });

const blobsWith = (...blobs: readonly Blob<unknown>[]) => [
  ...blobs,
  ...cardSchema.blobs,
  ...noteSchema.blobs,
  ...letterSchema.blobs,
];

const snapshotOf = async (queryable: Queryable) => new QueryableSnapshot(queryable, await queryable.store.snapshot());

async function timesIn(snapshot: QueryableSnapshot, link: Link<unknown>): Promise<number[]> {
  const times: number[] = [];
  for (const { data } of await snapshot.rowsOf(earliestArrivals.rowsWhere("object", new LinkValue(link))))
    times.push(data.at);
  return times;
}

function sides() {
  const backend = new BlobsBackend(memoryDatabase());
  const queryable = new TableQueryable(new Store(backend));
  return {
    queryable,
    snapshot: () => snapshotOf(queryable),
    async receive(at: number, root: DataObject, ...others: readonly Blob<unknown>[]) {
      const bundle = decodeBundle(encodeBundle(root.link, [root, ...blobsWith(...others)]));
      await tasksAt(queryable, at).run(new ReceiveBundleTask(bundle));
    },
    async record(at: number, root: DataObject, ...others: readonly DataObject[]) {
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
    await queryable.store.commit({ roots: [secret.link], blobs: [secret, ...secretSchema.blobs] });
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
    const image = new Blob(new TextEncoder().encode("an image"));
    const hello = encodeObject(letterSchema, {
      text: "hello",
      from: new LinkValue(ada.link),
      enclosedNote: new LinkValue(image.link),
    });
    await queryable.store.commit({ roots: [hello.link], blobs: [image, ...blobsWith(hello, ada)] });
    await queryable.store.commit(writtenObjectsOf([hello.link], 7));

    expect(await timesIn(await snapshot(), image.link)).toEqual([7]);
  });

  it("is when it was recorded, for a blob recorded that is not an object", async () => {
    const { queryable, snapshot } = sides();
    const image = new Blob(new TextEncoder().encode("an image"));
    await queryable.store.commit({ roots: [image.link], blobs: [image] });
    const snapshotOfHeld = await snapshot();
    await queryable.store.commit(writtenObjectsOf([image.link], 3));

    expect(await timesIn(snapshotOfHeld, image.link)).toEqual([]);
    expect(await timesIn(await snapshot(), image.link)).toEqual([3]);
  });

  it("is the earliest, for a blob that is not an object, recorded and then in the closure of a root", async () => {
    const { queryable, receive, snapshot } = sides();
    const ada = card("Ada");
    const image = new Blob(new TextEncoder().encode("an image"));
    const hello = encodeObject(letterSchema, {
      text: "hello",
      from: new LinkValue(ada.link),
      enclosedNote: new LinkValue(image.link),
    });
    await queryable.store.commit({ roots: [image.link], blobs: [image] });
    await queryable.store.commit(writtenObjectsOf([image.link], 3));
    await receive(7, hello, ada, image);
    await queryable.store.commit(writtenObjectsOf([image.link], 9));

    const snapshotOfAll = await snapshot();
    expect(await timesIn(snapshotOfAll, image.link)).toEqual([3]);
    expect(await timesIn(snapshotOfAll, hello.link)).toEqual([7]);
    expect(await timesIn(snapshotOfAll, letterSchema.link)).toEqual([7]);
  });

  it("is nothing for what the store holds with no record of it", async () => {
    const { queryable, snapshot } = sides();
    const ada = card("Ada");
    await queryable.store.commit({ roots: [ada.link], blobs: blobsWith(ada) });

    expect(await timesIn(await snapshot(), ada.link)).toEqual([]);
  });

  it("is read of a snapshot while the store fails to give its revision", async () => {
    let isRevisionGiven = true;
    const backend = new (class extends BlobsBackend {
      override async revision() {
        if (!isRevisionGiven) throw new Error("the revision is gone");
        return super.revision();
      }
    })(memoryDatabase());
    const queryable = new TableQueryable(new Store(backend));
    const ada = card("Ada");
    await queryable.store.commit({ roots: [ada.link], blobs: blobsWith(ada) });
    await queryable.store.commit(writtenObjectsOf([ada.link], 7));
    const snapshotBefore = await snapshotOf(queryable);
    isRevisionGiven = false;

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
