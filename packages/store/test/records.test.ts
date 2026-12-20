import {
  Blob,
  Closure,
  type DataObject,
  encodeObject,
  HeldBlobs,
  type Link,
  LinkValue,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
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
const utf8 = (text: string) => new Blob(new TextEncoder().encode(text));
const recordOf = (statement: TaggedObject) => encodeObject(recordSchema, { object: new LinkValue(statement.link) });
const batchOf = (statements: readonly DataObject[], blobs: readonly Blob[] = []) => ({
  statements: statements.map(({ link }) => link),
  blobs: [...statements, ...blobs],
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
    await store.commit(batchOf([taken(alice, 1)], [alice, ...cardSchema.blobs, ...takenSchema.blobs, stray]));
    expect(await backend.has(alice.link)).toBe(true);
    expect(await backend.has(takenSchema.link)).toBe(true);
    expect(await backend.has(stray.link)).toBe(false);
  });

  it("refuses a statement that is not an object", async () => {
    const { store } = sides();
    const image = utf8("an image");
    const refusal = store.commit({ statements: [image.link], blobs: [image] });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${image.link} is recorded but is not an object`);
  });

  it("writes the Record of a statement with the closure of the statement", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement], [alice, ...cardSchema.blobs, ...takenSchema.blobs]));
    const record = recordOf(statement);
    expect(await store.get(record.link)).toMatchObject({ bytes: record.bytes });
    const snapshot = await store.snapshot();
    expect(snapshot.revision).toBe(1);
    expect([...(await Closure.readFrom(snapshot, record.link)).blobs.keys()]).toContain(alice.link);
  });

  it("writes one Record of a statement, however often it is recorded", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    await store.commit({ roots: [alice.link], blobs: [alice, ...cardSchema.blobs] });
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement, statement], [...takenSchema.blobs]));
    const heldRevision = await backend.revision();
    await store.commit(batchOf([statement]));
    expect(await backend.revision()).toBe(heldRevision);
    expect(await backend.has(recordOf(statement).link)).toBe(true);
  });

  it("writes the Record of a statement at the revision it is first recorded at, however early it held the statement", async () => {
    const { store } = sides();
    const [alice, bob] = [card("Alice"), card("Bob")];
    await store.commit({ roots: [alice.link, bob.link], blobs: [alice, bob, ...cardSchema.blobs] });
    const revisionOfBob = await store.commit(batchOf([bob]));
    const revisionOfAlice = await store.commit(batchOf([alice]));
    expect(await store.commit(batchOf([bob]))).toBe(revisionOfAlice);
    const atBob = await store.snapshotAt(revisionOfBob);
    expect(await atBob.get(recordOf(bob).link)).toBeDefined();
    expect(await atBob.get(recordOf(alice).link)).toBeUndefined();
    expect(await (await store.snapshotAt(revisionOfAlice)).get(recordOf(alice).link)).toBeDefined();
  });

  it("records a statement it held before", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit({
      roots: [alice.link, statement.link],
      blobs: [alice, statement, ...cardSchema.blobs, ...takenSchema.blobs],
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
      blobs: [alice, ...cardSchema.blobs],
    });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${recordSchema.link} is recorded but is not among the blobs of the batch`);
    expect(await backend.revision()).toBe(0);
  });

  it("refuses a statement whose blob the batch does not give, though the store holds it", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit({
      roots: [alice.link, statement.link],
      blobs: [alice, statement, ...cardSchema.blobs, ...takenSchema.blobs],
    });
    const refusal = store.commit({ statements: [statement.link], blobs: [] });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${statement.link} is recorded but is not among the blobs of the batch`);
    expect(await backend.has(recordOf(statement).link)).toBe(false);
  });
});

describe("a store given a statement as an object", () => {
  const alice = card("Alice");
  const statement = encodeObject(takenSchema, { card: new LinkValue(alice), at: 1 });

  it("writes its Record with what the statement links to, where the batch gives no blobs", async () => {
    const { store } = sides();
    await store.commit({ statements: [statement] });
    expect([...(await Closure.readFrom(store, recordOf(statement).link)).blobs.keys()]).toEqual(
      expect.arrayContaining([statement.link, alice.link, takenSchema.link, cardSchema.link, recordSchema.link]),
    );
  });

  it("records one that it holds already", async () => {
    const { backend, store } = sides();
    await store.commit({ roots: [statement] });
    expect(await backend.has(recordOf(statement).link)).toBe(false);
    await store.commit({ statements: [await (await store.snapshot()).readObject(statement.link)] });
    expect(await backend.has(recordOf(statement).link)).toBe(true);
  });

  it("records it together with an object that reads the Record of it", async () => {
    const { backend, store } = sides();
    const shown = encodeObject(shownSchema, { card: new LinkValue(recordOf(statement)) });
    await store.commit({ roots: [shown], statements: [statement] });
    for (const { link } of [shown, recordOf(statement)]) expect(await backend.has(link)).toBe(true);
  });

  it("refuses an object that reads a Record of what the batch does not record, and keeps none of the batch", async () => {
    const { backend, store } = sides();
    const record = recordOf(statement);
    const shown = encodeObject(shownSchema, { card: new LinkValue(record) });
    const refusal = store.commit({ roots: [statement, shown] });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${record.link} is a Record, which a batch does not give`);
    expect(await backend.revision()).toBe(0);
  });
});

describe("a store given a statement as a link, and among the blobs an object of that link which reads its closure", () => {
  const alice = card("Alice");
  const statement = encodeObject(takenSchema, { card: new LinkValue(alice), at: 1 });
  const bytesOnly = new Blob(statement.bytes);
  const orders = [
    ["before", [statement, bytesOnly]],
    ["after", [bytesOnly, statement]],
  ] as const;

  it.each(orders)(
    "refuses the batch for what the blobs leave out, where the object comes %s a blob of its bytes",
    async (_, blobs) => {
      const { backend, store } = sides();
      await expect(store.commit({ statements: [statement.link], blobs })).rejects.toThrow(RefusedBatch);
      expect(await backend.revision()).toBe(0);
    },
  );

  it.each(orders)(
    "writes the closure of the object where the statement is given as it, and it comes %s a blob of its bytes",
    async (_, blobs) => {
      const { backend, store } = sides();
      await store.commit({ statements: [statement], blobs });
      expect(await backend.revision()).toBe(1);
      expect([...(await Closure.readFrom(store, recordOf(statement).link)).blobs.keys()]).toEqual(
        expect.arrayContaining([statement.link, alice.link, takenSchema.link, cardSchema.link]),
      );
    },
  );
});

describe("a store given a batch that links to what it writes with a Record", () => {
  it("keeps the Record schema as a root, of which the batch gives no blob", async () => {
    const { store } = sides();
    const statement = encodeObject(takenSchema, { card: new LinkValue(card("Alice")), at: 1 });
    await store.commit({ roots: [recordSchema.link], statements: [statement] });
    expect(await store.get(recordSchema.link)).toMatchObject({ bytes: recordSchema.bytes });
  });

  it("takes blobs that link to the schema root and leave it out", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    const blobs = [statement, alice, cardSchema, takenSchema].map(({ bytes }) => new Blob(bytes));
    await store.commit({ statements: [statement.link], blobs });
    expect([...(await Closure.readFrom(store, statement.link)).blobs.keys()]).toEqual(
      expect.arrayContaining([alice.link, cardSchema.link, takenSchema.link, schemaRoot.link]),
    );
  });
});

describe("an object received with a Record among its blobs", () => {
  it("is refused where it links to the Record and the snapshot does not hold it", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    const record = recordOf(statement);
    const shown = encodeObject(shownSchema, { card: new LinkValue(record.link) });
    const blobs = [...shownSchema.blobs, record, ...recordSchema.blobs, statement, alice];
    const received = new TaggedObject(shown, new HeldBlobs(blobs));
    await expect((await store.snapshot()).readReceivedObject(received)).rejects.toThrow(
      `${record.link} is a Record, which a batch does not give`,
    );
  });
});

describe("a store given a batch with roots and statements", () => {
  const [alice, bob] = [card("Alice"), card("Bob")];
  const statement = taken(bob, 1);
  const blobs = [alice, bob, statement, ...cardSchema.blobs, ...takenSchema.blobs];

  it("keeps the roots and records the statements in one put", async () => {
    let puts = 0;
    const backend = new (class extends BlobsBackend {
      override put(putBlobs: Iterable<Blob>): Promise<number> {
        puts += 1;
        return super.put(putBlobs);
      }
    })(memoryDatabase());
    const store = new Store(backend);
    await store.commit({ roots: [alice.link], statements: [statement.link], blobs });
    expect(puts).toBe(1);
    expect(await store.get(alice.link)).toMatchObject({ bytes: alice.bytes });
    expect(await backend.has(recordOf(statement).link)).toBe(true);
  });

  it("keeps none of the roots where it refuses a statement", async () => {
    const { backend, store } = sides();
    const absent = taken(card("absent"), 1);
    await expect(
      store.commit({ roots: [alice.link], statements: [absent.link], blobs: [...blobs, absent] }),
    ).rejects.toThrow(RefusedBatch);
    expect(await backend.revision()).toBe(0);
  });
});

describe("a store given a batch with a Record among its blobs", () => {
  it("refuses to write it though no root reaches the Record", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    const record = recordOf(statement);
    const blobs = [record, ...recordSchema.blobs, statement, alice, ...cardSchema.blobs, ...takenSchema.blobs];
    await expect(store.commit({ roots: [statement.link], blobs })).rejects.toThrow(
      `${record.link} is a Record, which a batch does not give`,
    );
  });

  it("refuses to record its statement, though it would write the same Record, and keeps none of the batch", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    const record = recordOf(statement);
    const blobs = [record, ...recordSchema.blobs, statement, alice, ...cardSchema.blobs, ...takenSchema.blobs];
    const refusal = store.commit({ statements: [statement.link], blobs });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${record.link} is a Record, which a batch does not give`);
    expect(await backend.revision()).toBe(0);
  });
});

describe("a store given a batch that links to a Record", () => {
  it("refuses to write it before it holds the Record, for a blob it does not hold", async () => {
    const { store } = sides();
    const record = recordOf(taken(card("Alice"), 1));
    const shown = encodeObject(shownSchema, { card: new LinkValue(record.link) });
    await expect(store.commit({ roots: [shown.link], blobs: [shown, ...shownSchema.blobs] })).rejects.toThrow(
      `${shown.link} links to ${record.link}, which neither the batch nor the store holds`,
    );
  });

  it("writes it once it holds the Record", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    const shown = encodeObject(shownSchema, { card: new LinkValue(recordOf(statement).link) });
    await store.commit(batchOf([statement], [alice, ...cardSchema.blobs, ...takenSchema.blobs]));
    await store.commit({ roots: [shown.link], blobs: [shown, ...shownSchema.blobs] });
    expect(await store.get(shown.link)).toMatchObject({ bytes: shown.bytes });
  });

  it("records a statement together with one that links to its Record", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    const record = recordOf(statement);
    const shown = encodeObject(shownSchema, { card: new LinkValue(record.link) });
    await store.commit(
      batchOf([statement, shown], [alice, ...cardSchema.blobs, ...takenSchema.blobs, ...shownSchema.blobs]),
    );
    for (const { link } of [record, shown, recordOf(shown)]) expect(await backend.has(link)).toBe(true);
  });

  it("records a statement that links to a Record it holds", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    const shown = encodeObject(shownSchema, { card: new LinkValue(recordOf(statement).link) });
    await store.commit(batchOf([statement], [alice, ...cardSchema.blobs, ...takenSchema.blobs]));
    await store.commit(batchOf([shown], [...shownSchema.blobs]));
    expect(await backend.has(recordOf(shown).link)).toBe(true);
  });
});

describe("a store that records a statement", () => {
  it("gives the closure of the statement, and of what links to it, as of any blob", async () => {
    const { store } = sides();
    const alice = card("Alice");
    await store.commit({ roots: [alice.link], blobs: [alice, ...cardSchema.blobs] });
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement], [...takenSchema.blobs]));
    const shown = encodeObject(shownSchema, { card: new LinkValue(statement.link) });
    await store.commit({ roots: [shown.link], blobs: [shown, ...shownSchema.blobs] });
    expect([...(await Closure.readFrom(store, statement.link)).blobs.keys()]).toEqual(
      expect.arrayContaining([statement.link, alice.link]),
    );
    expect([...(await Closure.readFrom(store, shown.link)).blobs.keys()]).toEqual(
      expect.arrayContaining([shown.link, statement.link]),
    );
  });

  it("gives its Record among the blobs of the closure of the Record, which are not sent", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement], [alice, ...cardSchema.blobs, ...takenSchema.blobs]));
    const record = recordOf(statement);
    const { blobs } = await Closure.readFrom(store, record.link);
    expect(() => [...sendableBlobs(blobs.values())]).toThrow(`${record.link} is a Record, which is not sent`);
    expect([...sendableBlobs((await Closure.readFrom(store, statement.link)).blobs.values())]).toHaveLength(
      blobs.size - 2,
    );
  });
});
