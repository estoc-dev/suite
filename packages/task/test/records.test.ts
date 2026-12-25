import { type Blob, DataObject, decodeBlob, encodeObject, Reference } from "@estoc/object";
import { ascending, type Queryable, QueryableSnapshot, recordedStatements } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table";
import { describe, expect, it } from "vitest";
import { functionsMade, rowsOverObjects } from "../../query/test/functions.ts";
import { linksIn, recordedStatementsIn } from "../../query/test/links-read.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  joinedBatch,
  recordedWrittenObjects,
  storeBatchOf,
  writtenObjectSchema,
  writtenObjectsOf,
} from "../src/index.ts";
import { readingOf } from "./tasks.ts";

const cardSchema = schema("Card", { name: string() });
const takenSchema = schema("Taken", { card: link(), at: integer() });
const namedSchema = schema("Named", { name: string(), at: integer() });
const card = (name: string) => encodeObject(cardSchema, { name });
const takenCardAt = (card: Blob, time: number) =>
  encodeObject(takenSchema, { card: Reference.fromBlob(card), at: time });
const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
const batchOf = (statements: readonly DataObject[]) => ({ statements });

const newQueryable = () =>
  new TableQueryable(new Store(new BlobsBackend(memoryDatabase())), memoryDatabase(), functionsMade());

describe("a store given a batch with roots and statements", () => {
  const [alice, bob] = [card("Alice"), card("Bob")];
  const statement = takenCardAt(bob, 1);

  it("takes the roots, statements and blobs of each batch joined into it", async () => {
    const queryable = newQueryable();
    await queryable.store.commit(
      storeBatchOf(joinedBatch({ roots: [alice] }, batchOf([statement]), writtenObjectsOf([alice], 2))),
    );
    expect(await queryable.store.get(alice.link)).toMatchObject({ bytes: alice.bytes });
    const [writtenObject] = writtenObjectsOf([alice], 2).statements;
    expect(await recordedStatementsIn(queryable)).toEqual([statement.link, writtenObject?.link].sort());
  });
});

describe("an index over records", () => {
  it("gives, of a reading, rows that link to what the reading reads", async () => {
    const takenStatements = rowsOverObjects(recordedStatements, takenSchema, takenSchema, ({ data }) => [data]);
    const queryable = newQueryable();
    const alice = card("Alice");
    await queryable.store.commit({ roots: [alice] });
    await queryable.store.commit(storeBatchOf(batchOf([takenCardAt(alice, 1)])));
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
      await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
        index.orderedBy(ascending("name")),
      )
    ).map(({ data }) => data.name);

  it("reads the objects that the Written Objects among the records link to", async () => {
    const queryable = newQueryable();
    const [alice, bob] = [card("Alice"), card("Bob")];
    await queryable.store.commit({
      roots: [alice, bob],
    });
    await queryable.store.commit(storeBatchOf(batchOf([takenCardAt(bob, 1)])));
    await queryable.store.commit(storeBatchOf(writtenObjectsOf([alice], 1)));
    expect(await namesByName(queryable, writtenNames)).toEqual(["Alice"]);
  });

  it("reads nothing for a Written Object that links to a blob that is not an object, and reads the others", async () => {
    const queryable = newQueryable();
    const alice = card("Alice");
    const image = utf8("not an object");
    await queryable.store.commit({
      roots: [alice],
    });
    await queryable.store.commit(storeBatchOf(writtenObjectsOf([alice, image], 1)));
    expect(await namesByName(queryable, writtenNames)).toEqual(["Alice"]);
  });

  it("reads no object whose Written Object only came to the store", async () => {
    const queryable = newQueryable();
    const mallory = card("Mallory");
    await queryable.store.commit({ roots: writtenObjectsOf([mallory], 1).statements });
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
    });
    await queryable.store.commit(storeBatchOf(batchOf([takenCardAt(alice, 1)])));
    await queryable.store.commit(storeBatchOf(writtenObjectsOf([bob], 1)));
    expect(await namesByName(queryable, index)).toEqual(["Bob"]);
    await queryable.store.commit(storeBatchOf(batchOf([takenCardAt(bob, 2)])));
    await queryable.store.commit(storeBatchOf(writtenObjectsOf([alice], 2)));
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
    await queryable.store.commit({ roots: [alice] });
    await queryable.store.commit(storeBatchOf(writtenObjectsOf([alice], 1)));
    await queryable.store.commit(storeBatchOf(writtenObjectsOf([alice], 1)));
    expect(await namesByName(queryable, index)).toEqual(["Alice"]);
    await queryable.store.commit(storeBatchOf(writtenObjectsOf([alice], 2)));
    expect(await namesByName(queryable, index)).toEqual(["Alice"]);
    const times: number[] = [];
    for (const statement of await recordedStatementsIn(queryable))
      times.push(
        new DataObject(await (await queryable.store.snapshot()).readObject(statement), writtenObjectSchema).data.at,
      );
    expect(times.sort()).toEqual([1, 2]);
  });
});

describe("the Written Objects among the records", () => {
  const writtenLinksIn = async (queryable: Queryable) =>
    (await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsOf(recordedWrittenObjects)).map(
      ({ link }) => link,
    );

  it("are rows with the links of the Written Objects, and none of a statement of another schema", async () => {
    const queryable = newQueryable();
    const alice = card("Alice");
    await queryable.store.commit({ roots: [alice] });
    await queryable.store.commit(storeBatchOf(batchOf([takenCardAt(alice, 1)])));
    const first = writtenObjectsOf([alice], 1);
    const second = writtenObjectsOf([alice], 2);
    await queryable.store.commit(storeBatchOf(first));
    await queryable.store.commit(storeBatchOf(second));
    expect((await writtenLinksIn(queryable)).sort()).toEqual(
      [...first.statements, ...second.statements].map(({ link }) => link).sort(),
    );
  });

  it("are none of a Written Object that only came to the store", async () => {
    const queryable = newQueryable();
    const mallory = card("Mallory");
    await queryable.store.commit({ roots: writtenObjectsOf([mallory], 1).statements });
    expect(await writtenLinksIn(queryable)).toEqual([]);
  });

  it("link under `object` to what was written, whatever the blob is", async () => {
    const queryable = newQueryable();
    const alice = card("Alice");
    const image = utf8("not an object");
    await queryable.store.commit({
      roots: [alice],
    });
    await queryable.store.commit(storeBatchOf(writtenObjectsOf([alice, image], 1)));
    await queryable.store.commit(storeBatchOf(writtenObjectsOf([alice], 2)));
    expect(await linksIn(queryable, recordedWrittenObjects.blobsLinkedAt("object"))).toEqual(
      [alice.link, image.link].sort(),
    );
  });
});
