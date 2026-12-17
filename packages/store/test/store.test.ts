import { AbsentBlob, Blob, digestOf, encodeObject, type Link, LinkValue, schemaRoot } from "@estoc/object";
import { array, type DataOf, link, optional, schema, string } from "@estoc/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import { type Batch, BlobsBackend, OutdatedSnapshot, RefusedBatch, Store } from "../src/index.ts";
import { memoryDatabase } from "./databases.ts";

// why: every field these tests write, each optional or an array, so that one schema takes all their objects.
const anything = schema("Anything", {
  text: optional(string()),
  hash: optional(string()),
  image: optional(link()),
  inner: optional(link()),
  received: optional(link()),
  attachments: array(link()),
});
const unnamedSchemas = [schema("Card", { name: string() }), schema("Tag", { text: string() })];
const utf8 = (text: string) => new Blob(new TextEncoder().encode(text));
type Anything = DataOf<typeof anything>;
const object = (data: Omit<Anything, "attachments"> & Partial<Pick<Anything, "attachments">>) =>
  encodeObject(anything, { attachments: [], ...data });

const linkHex = (target: Link<unknown>) => `da656f66215820${Buffer.from(digestOf(target)).toString("hex")}`;
const blobOfHex = (hex: string) => new Blob(Uint8Array.from(Buffer.from(hex, "hex")));

const batchOf = (objects: readonly Blob[], blobs: Iterable<Blob> = []): Batch => ({
  roots: objects.map(({ link }) => link),
  blobs: [...objects, ...blobs],
});

const newStore = (backend = new BlobsBackend(memoryDatabase())) => new Store(backend);

const backendGiving = (under: Link<unknown>, other: Link<unknown>): BlobsBackend =>
  new (class extends BlobsBackend {
    override get(link: Link<unknown>) {
      return super.get(link === under ? other : link);
    }
  })(memoryDatabase());

describe("a store", () => {
  it("gives a blob back by its link, and nothing for a link it does not hold", async () => {
    const store = newStore();
    const image = utf8("not an object");
    await store.commit(batchOf([object({ image: new LinkValue(image.link) })], [image, ...anything.blobs]));
    expect(await store.get(image.link)).toEqual(image);
    expect(await store.get(utf8("never written").link)).toBeUndefined();
  });

  it("refuses to give a blob when its backend gives other bytes under the link", async () => {
    const [keptObject, other] = [object({ text: "kept" }), object({ text: "other" })];
    const store = newStore(backendGiving(keptObject.link, other.link));
    await store.commit(batchOf([keptObject, other], anything.blobs));
    await expect(store.get(keptObject.link)).rejects.toThrow(`the blob given for ${keptObject.link} is another blob`);
  });

  it("keeps only the roots of a batch and the blobs they link to directly or indirectly", async () => {
    const store = newStore();
    const image = utf8("an image");
    const stray = utf8("led to by nothing written");
    const incomplete = object({ image: new LinkValue(utf8("held nowhere").link) });
    const note = object({ text: "hello", image: new LinkValue(image.link) });
    await store.commit(batchOf([note], [image, stray, incomplete, ...anything.blobs, ...unnamedSchemas]));
    expect(await store.get(note.link)).toMatchObject({ bytes: note.bytes });
    expect(await store.get(image.link)).toEqual(image);
    for (const link of [stray.link, incomplete.link, ...unnamedSchemas.map(({ link }) => link)])
      expect(await store.get(link)).toBeUndefined();
    await store.commit({ roots: [], blobs: [image, stray] });
    expect(await store.get(stray.link)).toBeUndefined();
  });

  it("takes a root that is not an object", async () => {
    const store = newStore();
    const image = utf8("an image");
    await store.commit({ roots: [image.link], blobs: [image] });
    expect(await store.get(image.link)).toEqual(image);
  });

  it("takes a root that it holds already, which the batch need not give", async () => {
    const store = newStore();
    const note = object({ text: "hello" });
    await store.commit(batchOf([note], anything.blobs));
    const reply = object({ inner: new LinkValue(note.link) });
    await store.commit({ roots: [note.link, reply.link], blobs: [reply] });
    expect(await store.get(reply.link)).toMatchObject({ bytes: reply.bytes });
  });

  it("refuses a root that neither the batch nor it holds, and keeps none of the batch", async () => {
    const store = newStore();
    const [note, other] = [object({ text: "hello" }), object({ text: "not given" })];
    const batch = { roots: [note.link, other.link], blobs: [note, ...anything.blobs] };
    await expect(store.commit(batch)).rejects.toThrow(
      `neither the batch nor the store holds ${other.link}, which the batch is to keep`,
    );
    expect((await store.snapshot()).revision).toBe(0);
  });

  it("refuses a batch in which a blob links to one that neither the batch nor the store holds, and keeps none of it", async () => {
    const store = newStore();
    const image = utf8("an image");
    const note = object({ text: "hello", image: new LinkValue(image.link) });
    const carriedObject = object({ text: "carried" });
    await expect(store.commit(batchOf([note], [carriedObject, ...anything.blobs]))).rejects.toThrow(
      `${note.link} links to ${image.link}, which neither the batch nor the store holds`,
    );
    const unheldSchema = schema("Unheld", { text: string() });
    const writtenObject = encodeObject(unheldSchema, { text: "hello" });
    await expect(store.commit(batchOf([writtenObject]))).rejects.toThrow(
      `${writtenObject.link} links to ${unheldSchema.link}`,
    );
    expect((await store.snapshot()).revision).toBe(0);
  });

  describe("given an object whose data is in many arrays", () => {
    const image = utf8("an image");
    const nested = (depth: number) =>
      blobOfHex(`da656f663f82${linkHex(anything.link)}${"81".repeat(depth)}${linkHex(image.link)}`);

    it("refuses a batch without what it links to where it reads as an object, and keeps that in its closure", async () => {
      const store = newStore();
      const deep = nested(253);
      const pointer = object({ inner: new LinkValue(deep.link) });
      await expect(store.commit(batchOf([pointer], [deep, ...anything.blobs]))).rejects.toThrow(
        `${deep.link} links to ${image.link}`,
      );
      await store.commit(batchOf([pointer], [deep, image, ...anything.blobs]));
      for (let read = 0; read < 2; read++)
        expect([...(await store.closure(pointer.link)).blobs.keys()]).toContain(image.link);
    });

    it("keeps it as bytes, without what it links to, where it nests too deep to read as an object, each time it is read", async () => {
      const store = newStore();
      const deep = nested(10_000);
      const pointer = object({ inner: new LinkValue(deep.link) });
      await store.commit(batchOf([pointer], [deep, ...anything.blobs]));
      for (let read = 0; read < 2; read++) {
        const closure = [...(await store.closure(pointer.link)).blobs.keys()];
        expect(closure).toContain(deep.link);
        expect(closure).not.toContain(image.link);
      }
    });
  });

  it("adds no blob to a batch without statements: it refuses one that leaves out the schema root, and takes one that gives it", async () => {
    const store = newStore();
    const note = object({ text: "hello" });
    await expect(store.commit(batchOf([note], [anything]))).rejects.toThrow(
      `${anything.link} links to ${schemaRoot.link}, which neither the batch nor the store holds`,
    );
    expect((await store.snapshot()).revision).toBe(0);
    await store.commit(batchOf([note], [anything, schemaRoot]));
    expect((await store.snapshot()).revision).toBe(1);
  });

  it("refuses a batch for what it is with a RefusedBatch, and passes on a backend's own failure as it is", async () => {
    const image = utf8("an image");
    const note = object({ text: "hello", image: new LinkValue(image.link) });
    const store = newStore();
    await expect(store.commit(batchOf([note], anything.blobs))).rejects.toThrow(RefusedBatch);
    await expect(store.commit({ roots: [note.link], blobs: [] })).rejects.toThrow(RefusedBatch);

    const diskError = new Error("the disk is gone");
    const failingStore = newStore(
      new (class extends BlobsBackend {
        override get = () => Promise.reject(diskError);
        override has = () => Promise.reject(diskError);
        override put = () => Promise.reject(diskError);
      })(memoryDatabase()),
    );
    await expect(failingStore.commit(batchOf([note], anything.blobs))).rejects.toBe(diskError);
    await expect(failingStore.commit(batchOf([note], [image, ...anything.blobs]))).rejects.toBe(diskError);
  });

  it("takes a batch whose blobs link to blobs it holds from an earlier write", async () => {
    const store = newStore();
    const image = utf8("an image");
    const first = object({ text: "first", image: new LinkValue(image.link) });
    await store.commit(batchOf([first], [image, ...anything.blobs]));
    const second = object({ text: "second", image: new LinkValue(image.link) });
    await store.commit(batchOf([second]));
    expect(await store.get(second.link)).toMatchObject({ bytes: second.bytes });
  });

  it("gives the revision it is at once a batch is put, the same one where it held all the blobs", async () => {
    const store = newStore();
    const first = object({ text: "first" });
    const revision = await store.commit(batchOf([first], anything.blobs));
    expect(revision).toBe((await store.snapshot()).revision);
    expect(await store.commit(batchOf([object({ text: "second" })]))).toBe(revision + 1);
    expect(await store.commit(batchOf([first], anything.blobs))).toBe(revision + 1);
  });

  it("puts a batch given a snapshot it is still at, and refuses with an OutdatedSnapshot one given a snapshot it took blobs since, keeping none of it", async () => {
    const store = newStore();
    const snapshot = await store.snapshot();
    expect(await store.commit(batchOf([object({ text: "first" })], anything.blobs), snapshot)).toBe(
      snapshot.revision + 1,
    );
    const second = object({ text: "second" });
    await expect(store.commit(batchOf([second]), snapshot)).rejects.toThrow(OutdatedSnapshot);
    expect(await store.get(second.link)).toBeUndefined();
  });

  it("refuses a batch given a snapshot of another store", async () => {
    const [store, other] = [newStore(), newStore()];
    await expect(
      store.commit(batchOf([object({ text: "first" })], anything.blobs), await other.snapshot()),
    ).rejects.toThrow("another store");
  });

  it("takes a string that is a link as a whole as a string, and does not ask for the blob it names", async () => {
    const store = newStore();
    const commitment = object({ hash: utf8("a secret").link });
    await store.commit(batchOf([commitment], anything.blobs));
    expect([...(await store.closure(commitment.link)).blobs.keys()].sort()).toEqual(
      [commitment.link, anything.link, schemaRoot.link].sort(),
    );
  });
});

describe("a store just made", () => {
  it("gives the connection of its backend, which the type of a store that is handed on leaves out", () => {
    const backend = new BlobsBackend(memoryDatabase());
    expect(new Store(backend).connection).toBe(backend.connection);
    expectTypeOf<Store>().not.toHaveProperty("connection");
  });
});

describe("a snapshot of a store", () => {
  it("gives the blobs the store held as it was taken, and none written since", async () => {
    const store = newStore();
    const [early, late] = [object({ text: "early" }), object({ text: "late" })];
    const earlyRevision = await store.commit(batchOf([early], anything.blobs));
    const snapshot = await store.snapshot();
    await store.commit(batchOf([late]));
    expect(snapshot.revision).toBe(earlyRevision);
    expect(await snapshot.get(early.link)).toMatchObject({ bytes: early.bytes });
    expect(await snapshot.get(late.link)).toBeUndefined();
    expect(await store.get(late.link)).toMatchObject({ bytes: late.bytes });
  });

  it("gives the closure of an object it holds, and refuses that of one written since", async () => {
    const store = newStore();
    const image = utf8("an image");
    const early = object({ text: "early", image: new LinkValue(image.link) });
    const late = object({ text: "late", inner: new LinkValue(early.link) });
    await store.commit(batchOf([early], [image, ...anything.blobs]));
    const snapshot = await store.snapshot();
    await store.commit(batchOf([late]));
    expect((await snapshot.closure(early.link)).blobs).toEqual((await store.closure(early.link)).blobs);
    await expect(snapshot.closure(late.link)).rejects.toThrow(new AbsentBlob(late.link).message);
  });

  it("is of the blobs written up to the revision it is taken at, and of none at 0", async () => {
    const store = newStore();
    const [early, late] = [object({ text: "early" }), object({ text: "late" })];
    const earlyRevision = await store.commit(batchOf([early], anything.blobs));
    await store.commit(batchOf([late]));
    const earlier = await store.snapshotAt(earlyRevision);
    expect(await earlier.get(early.link)).toMatchObject({ bytes: early.bytes });
    expect(await earlier.get(late.link)).toBeUndefined();
    expect(await (await store.snapshotAt(0)).get(early.link)).toBeUndefined();
  });

  it.each([-1, 1.5, Number.NaN])("is refused at %j, which is no revision", async (revision) => {
    await expect(newStore().snapshotAt(revision)).rejects.toThrow("a snapshot is at a revision");
  });

  it("is refused at a revision past that of the store", async () => {
    const store = newStore();
    const revision = await store.commit(batchOf([object({ text: "held" })], anything.blobs));
    await expect(store.snapshotAt(revision + 1)).rejects.toThrow(
      `the store is at revision ${revision}, and has no revision ${revision + 1}`,
    );
  });
});

describe("the closure of an object", () => {
  it("holds the object, the blobs it links to and theirs in turn, its schema and the schema root among them", async () => {
    const store = newStore();
    const image = utf8("an image");
    const inner = object({ image: new LinkValue(image.link) });
    const outer = object({ inner: new LinkValue(inner.link) });
    await store.commit(batchOf([outer], [inner, image, ...anything.blobs]));
    const { blobs } = await store.closure(outer.link);
    expect([...blobs.keys()].sort()).toEqual(
      [outer.link, inner.link, image.link, anything.link, schemaRoot.link].sort(),
    );
    expect(blobs.get(inner.link)).toMatchObject({ bytes: inner.bytes });
  });

  it("follows no link out of a blob that is not an object", async () => {
    const store = newStore();
    const target = object({ text: "target" });
    const blobs = [
      utf8(`see ${target.link}`),
      blobOfHex(linkHex(target.link)),
      blobOfHex(`81${linkHex(target.link)}`),
      new Blob(Uint8Array.of(...object({ received: new LinkValue(target.link) }).bytes, 0)),
    ];
    const outer = object({ attachments: blobs.map((blob) => new LinkValue(blob.link)) });
    await store.commit(batchOf([outer], [...blobs, target, ...anything.blobs]));
    const closure = await store.closure(outer.link);
    expect([...closure.blobs.keys()].sort()).toEqual(
      [outer.link, ...blobs.map((blob) => blob.link), anything.link, schemaRoot.link].sort(),
    );
    expect(await store.get(target.link)).toBeUndefined();
  });

  it("is refused when the backend gives other bytes under a link in it", async () => {
    const [inner, other] = [object({ text: "inner" }), object({ text: "other" })];
    const outer = object({ inner: new LinkValue(inner.link) });
    const store = newStore(backendGiving(inner.link, other.link));
    await store.commit(batchOf([outer, other], [inner, ...anything.blobs]));
    await expect(store.closure(outer.link)).rejects.toThrow(`the blob given for ${inner.link}`);
  });

  it("is refused when the backend no longer gives a blob in it", async () => {
    const [inner, absent] = [object({ text: "inner" }), object({ text: "absent" })];
    const outer = object({ inner: new LinkValue(inner.link) });
    const store = newStore(backendGiving(inner.link, absent.link));
    await store.commit(batchOf([outer], [inner, ...anything.blobs]));
    await expect(store.closure(outer.link)).rejects.toThrow(new AbsentBlob(inner.link).message);
  });

  it("is refused for a link the store does not hold", async () => {
    const { link } = object({ text: "absent" });
    await expect(newStore().closure(link)).rejects.toThrow(new AbsentBlob(link).message);
  });

  it("is refused for a blob the store holds that is not an object", async () => {
    const store = newStore();
    const image = utf8("an image");
    await store.commit(batchOf([image]));
    await expect(store.closure(image.link)).rejects.toThrow(`${image.link} is not an object`);
  });
});
