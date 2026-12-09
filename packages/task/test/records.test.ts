import { CollectionQueryable, recordedStatements, rowsInOrderOf } from "@estoc/collection";
import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  readObject,
  readObjectNaming,
} from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, joinedBatch, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import {
  functionGiving,
  functionsMade,
  indexOverObjects,
  recordedStatementsIn,
} from "../../collection/test/objects.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { recordedWrittenObjects, writtenObjectSchema, writtenObjectsOf } from "../src/index.ts";
import { readingOf } from "./tasks.ts";

const cardSchema = schema("Card", { name: string() });
const takenSchema = schema("Taken", { card: link(), at: integer() });
const shownSchema = schema("Shown", { card: link() });
const namedSchema = schema("Named", { name: string(), at: integer() });
const card = (name: string) => encodeObject(cardSchema, { name });
const taken = (of: { readonly link: Link<unknown> }, at: number) =>
  encodeObject(takenSchema, { card: new LinkValue(of.link), at });
const utf8 = (text: string) => new TextEncoder().encode(text);
const batchOf = (statements: readonly EncodedObject[], blobs: readonly Uint8Array[] = []) => ({
  statements: statements.map(({ link }) => link),
  blobs: [...statements.map(({ bytes }) => bytes), ...blobs],
});

const newQueryable = () => new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());

async function listOf<T>(links: AsyncIterable<T>): Promise<T[]> {
  const listed: T[] = [];
  for await (const link of links) listed.push(link);
  return listed;
}

describe("a store given a batch with roots and statements", () => {
  const [alice, bob] = [card("Alice"), card("Bob")];
  const statement = taken(bob, 1);

  it("takes the roots, statements and blobs of each batch joined into it", async () => {
    const queryable = newQueryable();
    await queryable.store.commit(
      joinedBatch(
        { roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] },
        batchOf([statement], [bob.bytes, ...takenSchema.blobs]),
        writtenObjectsOf([alice.link], 2),
      ),
    );
    expect(await queryable.store.get(alice.link)).toEqual(alice.bytes);
    const [writtenObjectLink] = writtenObjectsOf([alice.link], 2).statements;
    expect(await recordedStatementsIn(queryable)).toEqual([statement.link, writtenObjectLink]);
  });
});

describe("an index over records", () => {
  it("gives, of the snapshot of a reading, rows that link to what the reading reads", async () => {
    const takenStatements = indexOverObjects(recordedStatements, takenSchema, takenSchema, ({ data }) => [data]);
    const queryable = newQueryable();
    const alice = card("Alice");
    await queryable.store.commit({ roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] });
    await queryable.store.commit(batchOf([taken(alice, 1)], [...takenSchema.blobs]));
    const reading = await readingOf(queryable);
    const rows = await rowsInOrderOf(takenStatements.boundTo(reading.snapshot).orderedBy("at"));
    const names = rows.map(async ({ data }) => (await readObject(reading, data.card.link, cardSchema)).data.name);
    expect(await Promise.all(names)).toEqual(["Alice"]);
  });
});

describe("an index over written objects", () => {
  const writtenNames = indexOverObjects(
    recordedWrittenObjects.linksAt("object"),
    cardSchema,
    namedSchema,
    ({ data }) => [{ name: data.name, at: 0 }],
  );
  const namesByName = async (queryable: CollectionQueryable, index: typeof writtenNames) =>
    (
      await rowsInOrderOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("name"))
    ).map(({ data }) => data.name);

  it("reads the objects that the Written Objects among the records link to", async () => {
    const queryable = newQueryable();
    const [alice, bob] = [card("Alice"), card("Bob")];
    await queryable.store.commit({
      roots: [alice.link, bob.link],
      blobs: [alice.bytes, bob.bytes, ...cardSchema.blobs],
    });
    await queryable.store.commit(batchOf([taken(bob, 1)], [...takenSchema.blobs]));
    await queryable.store.commit(writtenObjectsOf([alice.link], 1));
    expect(await namesByName(queryable, writtenNames)).toEqual(["Alice"]);
  });

  it("reads nothing for a Written Object that links to a blob that is not an object, and reads the others", async () => {
    const queryable = newQueryable();
    const alice = card("Alice");
    const image = utf8("not an object");
    await queryable.store.commit({
      roots: [alice.link, linkOf(image)],
      blobs: [alice.bytes, ...cardSchema.blobs, image],
    });
    await queryable.store.commit(writtenObjectsOf([alice.link, linkOf(image)], 1));
    expect(await namesByName(queryable, writtenNames)).toEqual(["Alice"]);
  });

  it("reads no object whose Written Object only came to the store", async () => {
    const queryable = newQueryable();
    const mallory = card("Mallory");
    const { statements, blobs } = writtenObjectsOf([mallory.link], 1);
    await queryable.store.commit({ roots: statements, blobs: [mallory.bytes, ...cardSchema.blobs, ...blobs] });
    expect(await namesByName(queryable, writtenNames)).toEqual([]);
  });

  it("reads of a later snapshot only what was recorded since, among statements of other schemas", async () => {
    const readNames: string[] = [];
    const index = indexOverObjects(recordedWrittenObjects.linksAt("object"), cardSchema, namedSchema, ({ data }) => {
      readNames.push(data.name);
      return [{ name: data.name, at: 0 }];
    });
    const queryable = newQueryable();
    const [alice, bob] = [card("Alice"), card("Bob")];
    await queryable.store.commit({
      roots: [alice.link, bob.link],
      blobs: [alice.bytes, bob.bytes, ...cardSchema.blobs],
    });
    await queryable.store.commit(batchOf([taken(alice, 1)], [...takenSchema.blobs]));
    await queryable.store.commit(writtenObjectsOf([bob.link], 1));
    expect(await namesByName(queryable, index)).toEqual(["Bob"]);
    await queryable.store.commit(batchOf([taken(bob, 2)]));
    await queryable.store.commit(writtenObjectsOf([alice.link], 2));
    expect(await namesByName(queryable, index)).toEqual(["Alice", "Bob"]);
    expect(readNames).toEqual(["Bob", "Alice"]);
  });

  it("gives the rows of an object once that was written again, which is recorded with the time of each", async () => {
    const index = indexOverObjects(recordedWrittenObjects.linksAt("object"), cardSchema, namedSchema, ({ data }) => [
      { name: data.name, at: 0 },
    ]);
    const queryable = newQueryable();
    const alice = card("Alice");
    await queryable.store.commit({ roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] });
    await queryable.store.commit(writtenObjectsOf([alice.link], 1));
    await queryable.store.commit(writtenObjectsOf([alice.link], 1));
    expect(await namesByName(queryable, index)).toEqual(["Alice"]);
    await queryable.store.commit(writtenObjectsOf([alice.link], 2));
    expect(await namesByName(queryable, index)).toEqual(["Alice"]);
    const times: number[] = [];
    for (const statement of await recordedStatementsIn(queryable))
      times.push((await readObjectNaming(queryable.store, statement, writtenObjectSchema))?.data.at ?? -1);
    expect(times).toEqual([1, 2]);
  });
});

describe("the Written Objects among the records", () => {
  const writtenLinksIn = async (queryable: CollectionQueryable) =>
    (await listOf(recordedWrittenObjects.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(
      ({ link }) => link,
    );

  it("are rows with the links of the Written Objects, and none of a statement of another schema", async () => {
    const queryable = newQueryable();
    const alice = card("Alice");
    await queryable.store.commit({ roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] });
    await queryable.store.commit(batchOf([taken(alice, 1)], [...takenSchema.blobs]));
    const first = writtenObjectsOf([alice.link], 1);
    const second = writtenObjectsOf([alice.link], 2);
    await queryable.store.commit(first);
    await queryable.store.commit(second);
    expect((await writtenLinksIn(queryable)).sort()).toEqual([...first.statements, ...second.statements].sort());
  });

  it("are none of a Written Object that only came to the store", async () => {
    const queryable = newQueryable();
    const mallory = card("Mallory");
    const { statements, blobs } = writtenObjectsOf([mallory.link], 1);
    await queryable.store.commit({ roots: statements, blobs: [mallory.bytes, ...cardSchema.blobs, ...blobs] });
    expect(await writtenLinksIn(queryable)).toEqual([]);
  });

  it("link under `object` to what an index is given to read, whatever the blob is", async () => {
    const readLinks = recordedWrittenObjects
      .linksAt("object")
      .rowsOfFunction(functionGiving(shownSchema, ({ link }) => [{ card: new LinkValue(link) }]));
    const queryable = newQueryable();
    const alice = card("Alice");
    const image = utf8("not an object");
    await queryable.store.commit({
      roots: [alice.link, linkOf(image)],
      blobs: [alice.bytes, ...cardSchema.blobs, image],
    });
    await queryable.store.commit(writtenObjectsOf([alice.link, linkOf(image)], 1));
    await queryable.store.commit(writtenObjectsOf([alice.link], 2));
    const links = (await listOf(readLinks.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(
      ({ data }) => data.card.link,
    );
    expect(links.sort()).toEqual([alice.link, linkOf(image)].sort());
  });
});
