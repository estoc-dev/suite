import { type EncodedObject, encodeObject, type Link, LinkValue, linkOf } from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { BlobsBackend, RefusedBatch, recordSchema, Store, sendableBlobs } from "../src/index.ts";
import { memoryDatabase } from "./databases.ts";

const cardSchema = schema("Card", { name: string() });
const takenSchema = schema("Taken", { card: link(), at: integer() });
const shownSchema = schema("Shown", { card: link() });
const card = (name: string) => encodeObject(cardSchema, { name });
const taken = (of: { readonly link: Link<unknown> }, at: number) =>
  encodeObject(takenSchema, { card: new LinkValue(of.link), at });
const utf8 = (text: string) => new TextEncoder().encode(text);
const recordOf = (statement: { readonly link: Link<unknown> }) =>
  encodeObject(recordSchema, { object: new LinkValue(statement.link as Link<EncodedObject>) });
const batchOf = (statements: readonly EncodedObject[], blobs: readonly Uint8Array[] = []) => ({
  statements: statements.map(({ link }) => link),
  blobs: [...statements.map(({ bytes }) => bytes), ...blobs],
});

function sides() {
  const backend = new BlobsBackend(memoryDatabase());
  return { backend, store: new Store(backend) };
}

describe("a store given a batch with statements", () => {
  it("keeps what the batch gives of a statement's closure, and drops the rest", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const stray = utf8("not in the closure");
    await store.commit(batchOf([taken(alice, 1)], [alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs, stray]));
    expect(await backend.has(alice.link)).toBe(true);
    expect(await backend.has(takenSchema.link)).toBe(true);
    expect(await backend.has(linkOf(stray))).toBe(false);
  });

  it("refuses a statement that is not an object", async () => {
    const { store } = sides();
    const image = utf8("an image");
    const refusal = store.commit({ statements: [linkOf(image)], blobs: [image] });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${linkOf(image)} is recorded but is not an object`);
  });
});

describe("a store given a batch with a Record among its blobs", () => {
  it("refuses to write it though no root reaches the Record", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    const record = recordOf(statement);
    const blobs = [
      record.bytes,
      ...recordSchema.blobs,
      statement.bytes,
      alice.bytes,
      ...cardSchema.blobs,
      ...takenSchema.blobs,
    ];
    await expect(store.commit({ roots: [statement.link], blobs })).rejects.toThrow(
      `${record.link} is a Record, which a batch does not give`,
    );
  });
});

describe("a store given a batch that links to a Record", () => {
  it("refuses to write it before it holds the Record, for a blob it does not hold", async () => {
    const { store } = sides();
    const record = recordOf(taken(card("Alice"), 1));
    const shown = encodeObject(shownSchema, { card: new LinkValue(record.link) });
    await expect(store.commit({ roots: [shown.link], blobs: [shown.bytes, ...shownSchema.blobs] })).rejects.toThrow(
      `${shown.link} links to ${record.link}, which neither the batch nor the store holds`,
    );
  });
});

describe("a store that records a statement", () => {
  it("gives the closure of the statement, and of what links to it, as of any blob", async () => {
    const { store } = sides();
    const alice = card("Alice");
    await store.commit({ roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] });
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement], [...takenSchema.blobs]));
    const shown = encodeObject(shownSchema, { card: new LinkValue(statement.link) });
    await store.commit({ roots: [shown.link], blobs: [shown.bytes, ...shownSchema.blobs] });
    expect([...(await store.closure(statement.link)).keys()]).toEqual(
      expect.arrayContaining([statement.link, alice.link]),
    );
    expect([...(await store.closure(shown.link)).keys()]).toEqual(expect.arrayContaining([shown.link, statement.link]));
  });

  it("gives its Record among the blobs of the closure of the Record, which are not sent", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement], [alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs]));
    const record = recordOf(statement);
    const closure = await store.closure(record.link);
    expect(() => [...sendableBlobs(closure.values())]).toThrow(`${record.link} is a Record, which is not sent`);
    expect([...sendableBlobs((await store.closure(statement.link)).values())]).toHaveLength(closure.size - 2);
  });
});
