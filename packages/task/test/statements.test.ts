import { type Blob, DataObject, decodeBlob, encodeObject } from "@estoc/object";
import { ascending, type Queryable, QueryableSnapshot, roots } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { functionsMade, rowsOverObjects } from "../../query/test/functions.ts";
import { readLinks, readRootLinks } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { holdUnderRoot } from "../../store/test/hold-under-root.ts";
import { recordedWrittenObjects, writtenObjectSchema, writtenObjectsOf } from "../src/index.ts";
import { readingOf } from "./tasks.ts";

const cardSchema = schema("Card", { name: string() });
const takenSchema = schema("Taken", { card: link(), at: integer() });
const namedSchema = schema("Named", { name: string(), at: integer() });
const card = (name: string) => encodeObject(cardSchema, { name });
const takenCardAt = (card: Blob, time: number) => encodeObject(takenSchema, { card, at: time });
const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));

const newQueryable = () =>
  new TableQueryable(new Store(new BlobsBackend(memoryDatabase())), memoryDatabase(), functionsMade());

describe("a store that a batch of statements is committed to", () => {
  const [alice, bob] = [card("Alice"), card("Bob")];
  const statement = takenCardAt(bob, 1);

  it("records each statement, and holds what the statements link to", async () => {
    const queryable = newQueryable();
    const writtenObjects = writtenObjectsOf([alice], 2);
    await queryable.store.commit({ roots: [statement, ...writtenObjects], at: 0 });
    expect(await queryable.store.get(alice.link)).toMatchObject({ bytes: alice.bytes });
    expect(await readRootLinks(queryable)).toEqual([statement.link, ...writtenObjects.map(({ link }) => link)].sort());
  });
});

describe("an index over statements", () => {
  it("gives, of a reading, rows that link to what the reading reads", async () => {
    const takenStatements = rowsOverObjects(roots, takenSchema, takenSchema, async function* (taken) {
      yield { ...taken.data, card: await taken.readLinkedBlob(taken.data.card.link) };
    });
    const queryable = newQueryable();
    const alice = card("Alice");
    await queryable.store.commit({ roots: [takenCardAt(alice, 1)], at: 0 });
    const reading = await readingOf(queryable);
    const rows = await reading.rowsInOrderOf(takenStatements.orderedBy(ascending("at")));
    const names = rows.map(
      async ({ data }) => new DataObject(await reading.readObject(data.card.link), cardSchema).data.name,
    );
    expect(await Promise.all(names)).toEqual(["Alice"]);
  });
});

describe("an index over written objects", () => {
  const writtenNames = rowsOverObjects(
    recordedWrittenObjects.blobsLinkedAt("object"),
    cardSchema,
    namedSchema,
    ({ data }) => [{ name: data.name, at: 0 }],
  );
  const namesByName = async (queryable: Queryable, index: typeof writtenNames) =>
    (
      await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
        index.orderedBy(ascending("name")),
      )
    ).map(({ data }) => data.name);

  it("reads the objects that the Written Objects among the roots link to", async () => {
    const queryable = newQueryable();
    const [alice, bob] = [card("Alice"), card("Bob")];
    await queryable.store.commit({
      roots: [alice, bob],
      at: 0,
    });
    await queryable.store.commit({ roots: [takenCardAt(bob, 1)], at: 0 });
    await queryable.store.commit({ roots: writtenObjectsOf([alice], 1), at: 0 });
    expect(await namesByName(queryable, writtenNames)).toEqual(["Alice"]);
  });

  it("reads nothing for a Written Object that links to a blob that is not an object, and reads the others", async () => {
    const queryable = newQueryable();
    const alice = card("Alice");
    const image = utf8("not an object");
    await queryable.store.commit({ roots: writtenObjectsOf([alice, image], 1), at: 0 });
    expect(await namesByName(queryable, writtenNames)).toEqual(["Alice"]);
  });

  it("reads no object whose Written Object only came to the store", async () => {
    const queryable = newQueryable();
    const mallory = card("Mallory");
    await holdUnderRoot(queryable.store, ...writtenObjectsOf([mallory], 1));
    expect(await namesByName(queryable, writtenNames)).toEqual([]);
  });

  it("gives of a later snapshot the rows of what was recorded since, among statements of other schemas, and runs its function once on each object", async () => {
    const readNames: string[] = [];
    const index = rowsOverObjects(
      recordedWrittenObjects.blobsLinkedAt("object"),
      cardSchema,
      namedSchema,
      ({ data }) => {
        readNames.push(data.name);
        return [{ name: data.name, at: 0 }];
      },
    );
    const queryable = newQueryable();
    const [alice, bob] = [card("Alice"), card("Bob")];
    await queryable.store.commit({
      roots: [alice, bob],
      at: 0,
    });
    await queryable.store.commit({ roots: [takenCardAt(alice, 1)], at: 0 });
    await queryable.store.commit({ roots: writtenObjectsOf([bob], 1), at: 0 });
    expect(await namesByName(queryable, index)).toEqual(["Bob"]);
    await queryable.store.commit({ roots: [takenCardAt(bob, 2)], at: 0 });
    await queryable.store.commit({ roots: writtenObjectsOf([alice], 2), at: 0 });
    expect(await namesByName(queryable, index)).toEqual(["Alice", "Bob"]);
    expect(readNames.sort()).toEqual(["Alice", "Bob"]);
  });

  it("gives the rows of an object once that was written again, which is recorded with the time of each", async () => {
    const index = rowsOverObjects(
      recordedWrittenObjects.blobsLinkedAt("object"),
      cardSchema,
      namedSchema,
      ({ data }) => [{ name: data.name, at: 0 }],
    );
    const queryable = newQueryable();
    const alice = card("Alice");
    await queryable.store.commit({ roots: writtenObjectsOf([alice], 1), at: 0 });
    await queryable.store.commit({ roots: writtenObjectsOf([alice], 1), at: 0 });
    expect(await namesByName(queryable, index)).toEqual(["Alice"]);
    await queryable.store.commit({ roots: writtenObjectsOf([alice], 2), at: 0 });
    expect(await namesByName(queryable, index)).toEqual(["Alice"]);
    const times: number[] = [];
    for (const statement of await readRootLinks(queryable))
      times.push(
        new DataObject(await (await queryable.store.readHead()).readObject(statement), writtenObjectSchema).data.at,
      );
    expect(times.sort()).toEqual([1, 2]);
  });
});

describe("the Written Objects among the roots", () => {
  const writtenLinksIn = async (queryable: Queryable) =>
    (await readRows(new QueryableSnapshot(queryable, await queryable.store.readHead()), recordedWrittenObjects)).map(
      ({ link }) => link,
    );

  it("are rows with the links of the Written Objects, and none of a statement of another schema", async () => {
    const queryable = newQueryable();
    const alice = card("Alice");
    await queryable.store.commit({ roots: [takenCardAt(alice, 1)], at: 0 });
    const first = writtenObjectsOf([alice], 1);
    const second = writtenObjectsOf([alice], 2);
    await queryable.store.commit({ roots: first, at: 0 });
    await queryable.store.commit({ roots: second, at: 0 });
    expect((await writtenLinksIn(queryable)).sort()).toEqual([...first, ...second].map(({ link }) => link).sort());
  });

  it("are none of a Written Object that only came to the store", async () => {
    const queryable = newQueryable();
    const mallory = card("Mallory");
    await holdUnderRoot(queryable.store, ...writtenObjectsOf([mallory], 1));
    expect(await writtenLinksIn(queryable)).toEqual([]);
  });

  it("link under `object` to what was written, whatever the blob is", async () => {
    const queryable = newQueryable();
    const alice = card("Alice");
    const image = utf8("not an object");
    await queryable.store.commit({ roots: writtenObjectsOf([alice, image], 1), at: 0 });
    await queryable.store.commit({ roots: writtenObjectsOf([alice], 2), at: 0 });
    expect(await readLinks(queryable, recordedWrittenObjects.blobsLinkedAt("object"))).toEqual(
      [alice.link, image.link].sort(),
    );
  });
});
