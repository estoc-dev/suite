import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
} from "@estoc/object";
import { link, optional, schema, secretSchema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  type ArrivalData,
  arrivalFunctions,
  earliestArrivalsOf,
  FunctionTable,
  receiveBundle,
  SqliteBackend,
  Store,
  type UniformCollection,
  writtenObjectsOf,
} from "../src/index.ts";
import { memoryDatabases } from "./databases.ts";
import { taskOf } from "./objects.ts";

// A letter names the card of whoever wrote it and may enclose a note, so the closure of a letter
// holds an object of the schema whose arrivals are asked for and one of another.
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

const arrivalsOfCards = earliestArrivalsOf(cardSchema);
const functions = new FunctionTable(arrivalFunctions);
const arrivalsOf = async (store: Store) => arrivalsOfCards.boundTo(await store.snapshot());

async function timesIn(arrivals: UniformCollection<ArrivalData>, link: Link<unknown>): Promise<number[]> {
  const times: number[] = [];
  for await (const { data } of arrivals.rowsWhere("object", new LinkValue(link))) times.push(data.at);
  return times;
}

function sides() {
  const backend = new SqliteBackend(memoryDatabases());
  const store = new Store(backend, functions);
  return {
    store,
    arrivals: () => arrivalsOf(store),
    async receive(at: number, root: EncodedObject, ...others: readonly EncodedObject[]) {
      const bundle = decodeBundle(encodeBundle(root.link, [root.bytes, ...blobsWith(...others)]));
      await receiveBundle(bundle, await taskOf(store, at));
    },
    async record(at: number, root: EncodedObject, ...others: readonly EncodedObject[]) {
      await store.write({ roots: [root.link], blobs: blobsWith(root, ...others) });
      await store.record(writtenObjectsOf([root.link], at));
    },
  };
}

describe("when something came to a user's devices, by the records of a store", () => {
  it("is when its bundle came in, for the root of a bundle", async () => {
    const { receive, arrivals } = sides();
    const ada = card("Ada");
    const hello = letter("hello", ada);
    await receive(5, hello, ada);

    expect(await timesIn(await arrivals(), hello.link)).toEqual([5]);
  });

  it("is when the user wrote it, for a recorded object", async () => {
    const { record, arrivals } = sides();
    const ada = card("Ada");
    const hello = letter("hello", ada);
    await record(7, hello, ada);

    expect(await timesIn(await arrivals(), hello.link)).toEqual([7]);
  });

  it("is that of the root, for an object of the schema in the closure of a root", async () => {
    const { receive, record, arrivals } = sides();
    const [ada, ben] = [card("Ada"), card("Ben")];
    await receive(5, letter("hello", ada), ada);
    await record(7, letter("hi", ben), ben);

    const earliestArrivals = await arrivals();
    expect(await timesIn(earliestArrivals, ada.link)).toEqual([5]);
    expect(await timesIn(earliestArrivals, ben.link)).toEqual([7]);
  });

  it("is that of the root, for an object in a closure that holds a Secret as well", async () => {
    const { store, record, arrivals } = sides();
    const ada = card("Ada");
    const secret = encodeObject(secretSchema, { bytes: Uint8Array.of(7) });
    await store.write({ roots: [secret.link], blobs: [secret.bytes, ...secretSchema.blobs] });
    await record(7, letter("the key is enclosed", ada, secret), ada);

    expect(await timesIn(await arrivals(), ada.link)).toEqual([7]);
  });

  it("is the earliest, for what several records have", async () => {
    const { receive, record, arrivals } = sides();
    const ada = card("Ada");
    const hello = letter("hello", ada);
    await receive(9, hello, ada);
    await record(4, letter("an earlier draft", ada), ada);
    await receive(6, hello, ada);

    const earliestArrivals = await arrivals();
    expect(await timesIn(earliestArrivals, hello.link)).toEqual([6]);
    expect(await timesIn(earliestArrivals, ada.link)).toEqual([4]);
  });

  it("is nothing for a blob of a closure that is of another schema", async () => {
    const { receive, arrivals } = sides();
    const [ada, enclosedNote] = [card("Ada"), note("see you soon")];
    await receive(5, letter("hello", ada, enclosedNote), ada, enclosedNote);

    const earliestArrivals = await arrivals();
    expect(await timesIn(earliestArrivals, enclosedNote.link)).toEqual([]);
    expect(await timesIn(earliestArrivals, letterSchema.link)).toEqual([]);
  });

  it("is that of the root for a blob in its closure that names the schema, whether or not it fits it", async () => {
    const { store, arrivals } = sides();
    const ada = card("Ada");
    const nameless = objectFormat.encode(new ObjectValue(cardSchema.link, {}));
    const hello = encodeObject(letterSchema, {
      text: "hello",
      from: new LinkValue(ada.link),
      enclosedNote: new LinkValue(linkOf(nameless)),
    });
    await store.write({ roots: [hello.link], blobs: [nameless, ...blobsWith(hello, ada)] });
    await store.record(writtenObjectsOf([hello.link], 7));

    const earliestArrivals = await arrivals();
    expect(await timesIn(earliestArrivals, ada.link)).toEqual([7]);
    expect(await timesIn(earliestArrivals, linkOf(nameless))).toEqual([7]);
  });

  it("is nothing for what the store holds with no record of it", async () => {
    const { store, arrivals } = sides();
    const ada = card("Ada");
    await store.write({ roots: [ada.link], blobs: blobsWith(ada) });

    expect(await timesIn(await arrivals(), ada.link)).toEqual([]);
  });

  it("is read of a snapshot while the store fails to count its blobs", async () => {
    let isCountable = true;
    const backend = new (class extends SqliteBackend {
      override async blobCount() {
        if (!isCountable) throw new Error("the count is gone");
        return super.blobCount();
      }
    })(memoryDatabases());
    const store = new Store(backend, functions);
    const ada = card("Ada");
    await store.write({ roots: [ada.link], blobs: blobsWith(ada) });
    await store.record(writtenObjectsOf([ada.link], 7));
    const earliestArrivals = await arrivalsOf(store);
    isCountable = false;

    expect(await timesIn(earliestArrivals, ada.link)).toEqual([7]);
  });

  it("takes in what is recorded after, when read of a later snapshot", async () => {
    const { receive, arrivals } = sides();
    const [ada, ben] = [card("Ada"), card("Ben")];
    await receive(5, letter("hello", ada), ada);
    const before = await arrivals();
    await receive(8, letter("hi", ben), ben);

    expect(await timesIn(before, ben.link)).toEqual([]);
    expect(await timesIn(await arrivals(), ben.link)).toEqual([8]);
  });
});
