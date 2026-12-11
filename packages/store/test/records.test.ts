import { type EncodedObject, encodeObject, type Link, LinkValue, linkOf } from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { BlobsBackend, RefusedBatch, recordSchema, Store, sendableBlobs } from "../src/index.ts";
import { firstLinksIn } from "./blobs-backend.ts";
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

  it("writes the Record of each statement after the closure of the statement", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement], [alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs]));
    const record = recordOf(statement);
    expect(await store.get(record.link)).toEqual(record.bytes);
    const held = await firstLinksIn(backend);
    const closure = [...(await store.closure(statement.link)).keys()];
    expect(held).toContain(record.link);
    expect(held.slice(0, held.indexOf(record.link))).toEqual(expect.arrayContaining(closure));
  });

  it("writes one Record of a statement, however often it is recorded", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    await store.commit({ roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] });
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement, statement], [...takenSchema.blobs]));
    const heldCount = await backend.blobCount();
    await store.commit(batchOf([statement]));
    expect(await backend.blobCount()).toBe(heldCount);
    expect(await backend.has(recordOf(statement).link)).toBe(true);
  });

  it("writes the Records in the order the statements are first recorded, whichever of them it held first", async () => {
    const { backend, store } = sides();
    const [alice, bob] = [card("Alice"), card("Bob")];
    await store.commit({ roots: [alice.link, bob.link], blobs: [alice.bytes, bob.bytes, ...cardSchema.blobs] });
    await store.commit(batchOf([bob]));
    await store.commit(batchOf([alice]));
    await store.commit(batchOf([bob]));
    const records = (await firstLinksIn(backend)).filter(
      (link) => link === recordOf(alice).link || link === recordOf(bob).link,
    );
    expect(records).toEqual([recordOf(bob).link, recordOf(alice).link]);
  });

  it("records a statement it held before", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit({
      roots: [alice.link, statement.link],
      blobs: [alice.bytes, statement.bytes, ...cardSchema.blobs, ...takenSchema.blobs],
    });
    expect(await backend.has(recordOf(statement).link)).toBe(false);
    await store.commit(batchOf([statement]));
    expect(await backend.has(recordOf(statement).link)).toBe(true);
  });

  it("records the Record schema as any statement, where the batch gives its blob", async () => {
    const { backend, store } = sides();
    await store.commit({ statements: [recordSchema.link], blobs: recordSchema.blobs });
    expect(await backend.has(recordOf(recordSchema).link)).toBe(true);
  });

  it("refuses a statement whose closure holds a blob that neither the batch nor the store holds, and writes no Record", async () => {
    const { backend, store } = sides();
    const absent = card("absent");
    const statement = taken(absent, 1);
    await expect(store.commit(batchOf([statement], [...takenSchema.blobs]))).rejects.toThrow(
      `${statement.link} links to ${absent.link}, which neither the batch nor the store holds`,
    );
    expect(await backend.has(recordOf(statement).link)).toBe(false);
  });

  it("refuses a batch that records the Record schema and does not give its blob, and keeps none of it", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const refusal = store.commit({
      statements: [alice.link, recordSchema.link],
      blobs: [alice.bytes, ...cardSchema.blobs],
    });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${recordSchema.link} is recorded but is not among the blobs of the batch`);
    expect(await backend.blobCount()).toBe(0);
  });

  it("refuses a statement whose blob the batch does not give, though the store holds it", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit({
      roots: [alice.link, statement.link],
      blobs: [alice.bytes, statement.bytes, ...cardSchema.blobs, ...takenSchema.blobs],
    });
    const refusal = store.commit({ statements: [statement.link], blobs: [] });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${statement.link} is recorded but is not among the blobs of the batch`);
    expect(await backend.has(recordOf(statement).link)).toBe(false);
  });
});

describe("a store given a batch with roots and statements", () => {
  const [alice, bob] = [card("Alice"), card("Bob")];
  const statement = taken(bob, 1);
  const blobs = [alice.bytes, bob.bytes, statement.bytes, ...cardSchema.blobs, ...takenSchema.blobs];

  it("keeps the roots and records the statements in one put", async () => {
    let puts = 0;
    const backend = new (class extends BlobsBackend {
      override put(putBlobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<number> {
        puts += 1;
        return super.put(putBlobs);
      }
    })(memoryDatabase());
    const store = new Store(backend);
    await store.commit({ roots: [alice.link], statements: [statement.link], blobs });
    expect(puts).toBe(1);
    expect(await store.get(alice.link)).toEqual(alice.bytes);
    expect(await backend.has(recordOf(statement).link)).toBe(true);
  });

  it("keeps none of the roots where it refuses a statement", async () => {
    const { backend, store } = sides();
    const absent = taken(card("absent"), 1);
    await expect(
      store.commit({ roots: [alice.link], statements: [absent.link], blobs: [...blobs, absent.bytes] }),
    ).rejects.toThrow(RefusedBatch);
    expect(await backend.blobCount()).toBe(0);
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

  it("refuses to record its statement, though it would write the same Record, and keeps none of the batch", async () => {
    const { backend, store } = sides();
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
    const refusal = store.commit({ statements: [statement.link], blobs });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${record.link} is a Record, which a batch does not give`);
    expect(await backend.blobCount()).toBe(0);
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

  it("writes it once it holds the Record", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    const shown = encodeObject(shownSchema, { card: new LinkValue(recordOf(statement).link) });
    await store.commit(batchOf([statement], [alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs]));
    await store.commit({ roots: [shown.link], blobs: [shown.bytes, ...shownSchema.blobs] });
    expect(await store.get(shown.link)).toEqual(shown.bytes);
  });

  it("records a statement together with one that links to its Record, which it writes first", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    const record = recordOf(statement);
    const shown = encodeObject(shownSchema, { card: new LinkValue(record.link) });
    await store.commit(
      batchOf([statement, shown], [alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs, ...shownSchema.blobs]),
    );
    const held = await firstLinksIn(backend);
    expect(held).toEqual(expect.arrayContaining([recordOf(shown).link, shown.link]));
    expect(held.slice(0, held.indexOf(shown.link))).toContain(record.link);
  });

  it("records a statement that links to a Record it holds", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    const shown = encodeObject(shownSchema, { card: new LinkValue(recordOf(statement).link) });
    await store.commit(batchOf([statement], [alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs]));
    await store.commit(batchOf([shown], [...shownSchema.blobs]));
    expect(await backend.has(recordOf(shown).link)).toBe(true);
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
