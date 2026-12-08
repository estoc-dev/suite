import { digestOf, encodeObject, type Link, LinkValue, linkOf, rootSchema } from "@estoc/object";
import { array, type DataOf, link, optional, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { type Batch, BlobsBackend, CollectionQueryable, OutcomesBackend, RefusedBatch, Store } from "../src/index.ts";
import { memoryDatabases } from "./databases.ts";
import { heldLinksIn } from "./objects.ts";

// why: every field these tests write, each optional or an array, so that one schema takes all their objects.
const anything = schema("Anything", {
  text: optional(string()),
  hash: optional(string()),
  image: optional(link()),
  inner: optional(link()),
  received: optional(link()),
  attachments: array(link()),
});
const unnamedSchemas = [schema("Card", { name: string() }), schema("Tag", { text: string() })].map(
  ({ bytes }) => bytes,
);
const utf8 = (text: string) => new TextEncoder().encode(text);
type Anything = DataOf<typeof anything>;
const object = (data: Omit<Anything, "attachments"> & Partial<Pick<Anything, "attachments">>) =>
  encodeObject(anything, { attachments: [], ...data });

const batchOf = (
  objects: readonly { readonly link: Link<unknown>; readonly bytes: Uint8Array }[],
  blobs: Iterable<Uint8Array> = [],
): Batch => ({ roots: objects.map(({ link }) => link), blobs: [...objects.map(({ bytes }) => bytes), ...blobs] });

const newStore = (backend = new BlobsBackend(memoryDatabases())) => new Store(backend);

// why: a store lists none of its blobs, so a test that asks which it holds, and in what order, reads them of a queryable.
const newQueryable = (backend = new BlobsBackend(memoryDatabases())) =>
  new CollectionQueryable(new OutcomesBackend(backend));

const backendGiving = (under: Link<unknown>, other: Link<unknown>): BlobsBackend =>
  new (class extends BlobsBackend {
    override get(link: Link<unknown>) {
      return super.get(link === under ? other : link);
    }
  })(memoryDatabases());

describe("a store", () => {
  it("gives a blob back by its link, and nothing for a link it does not hold", async () => {
    const store = newStore();
    const image = utf8("not an object");
    await store.commit(batchOf([object({ image: new LinkValue(linkOf(image)) })], [image, ...anything.blobs]));
    expect(await store.get(linkOf(image))).toEqual(image);
    expect(await store.get(linkOf(utf8("never written")))).toBeUndefined();
  });

  it("refuses to give a blob when its backend gives other bytes under the link", async () => {
    const [keptObject, other] = [object({ text: "kept" }), object({ text: "other" })];
    const store = newStore(backendGiving(keptObject.link, other.link));
    await store.commit(batchOf([keptObject, other], anything.blobs));
    await expect(store.get(keptObject.link)).rejects.toThrow(`another blob under ${keptObject.link}`);
  });

  it("keeps of the blobs of a batch only those in the closures of its roots", async () => {
    const store = newStore();
    const image = utf8("an image");
    const stray = utf8("led to by nothing written");
    const incomplete = object({ image: new LinkValue(linkOf(utf8("held nowhere"))) });
    const note = object({ text: "hello", image: new LinkValue(linkOf(image)) });
    await store.commit(batchOf([note], [image, stray, incomplete.bytes, ...anything.blobs, ...unnamedSchemas]));
    expect(await store.get(note.link)).toEqual(note.bytes);
    expect(await store.get(linkOf(image))).toEqual(image);
    for (const link of [linkOf(stray), incomplete.link, ...unnamedSchemas.map(linkOf)])
      expect(await store.get(link)).toBeUndefined();
    await store.commit({ roots: [], blobs: [image, stray] });
    expect(await store.get(linkOf(stray))).toBeUndefined();
  });

  it("takes a root that is not an object", async () => {
    const store = newStore();
    const image = utf8("an image");
    await store.commit({ roots: [linkOf(image)], blobs: [image] });
    expect(await store.get(linkOf(image))).toEqual(image);
  });

  it("takes a root that it holds already, which the batch need not give", async () => {
    const store = newStore();
    const note = object({ text: "hello" });
    await store.commit(batchOf([note], anything.blobs));
    const reply = object({ inner: new LinkValue(note.link) });
    await store.commit({ roots: [note.link, reply.link], blobs: [reply.bytes] });
    expect(await store.get(reply.link)).toEqual(reply.bytes);
  });

  it("refuses a root that neither the batch nor it holds, and keeps none of the batch", async () => {
    const queryable = newQueryable();
    const { store } = queryable;
    const [note, other] = [object({ text: "hello" }), object({ text: "not given" })];
    const batch = { roots: [note.link, other.link], blobs: [note.bytes, ...anything.blobs] };
    await expect(store.commit(batch)).rejects.toThrow(
      `neither the batch nor the store holds ${other.link}, which the batch is to keep`,
    );
    expect(await heldLinksIn(queryable)).toEqual([]);
  });

  it("refuses a batch in which a blob links to one that neither the batch nor the store holds, and keeps none of it", async () => {
    const queryable = newQueryable();
    const { store } = queryable;
    const image = utf8("an image");
    const note = object({ text: "hello", image: new LinkValue(linkOf(image)) });
    const carriedObject = object({ text: "carried" });
    await expect(store.commit(batchOf([note], [carriedObject.bytes, ...anything.blobs]))).rejects.toThrow(
      `${note.link} links to ${linkOf(image)}, which neither the batch nor the store holds`,
    );
    const unheldSchema = schema("Unheld", { text: string() });
    const writtenObject = encodeObject(unheldSchema, { text: "hello" });
    await expect(store.commit(batchOf([writtenObject]))).rejects.toThrow(
      `${writtenObject.link} links to ${unheldSchema.link}`,
    );
    expect(await heldLinksIn(queryable)).toEqual([]);
  });

  it("adds no blob to a batch without statements: it refuses one that leaves out the root schema, and takes one that gives it", async () => {
    const queryable = newQueryable();
    const { store } = queryable;
    const note = object({ text: "hello" });
    await expect(store.commit(batchOf([note], [anything.bytes]))).rejects.toThrow(
      `${anything.link} links to ${rootSchema.link}, which neither the batch nor the store holds`,
    );
    expect(await heldLinksIn(queryable)).toEqual([]);
    await store.commit(batchOf([note], [anything.bytes, rootSchema.bytes]));
    expect(await heldLinksIn(queryable)).toEqual([rootSchema.link, anything.link, note.link]);
  });

  it("refuses a batch for what it is with a RefusedBatch, and passes on a backend's own failure as it is", async () => {
    const image = utf8("an image");
    const note = object({ text: "hello", image: new LinkValue(linkOf(image)) });
    const store = newStore();
    await expect(store.commit(batchOf([note], anything.blobs))).rejects.toThrow(RefusedBatch);
    await expect(store.commit({ roots: [note.link], blobs: [] })).rejects.toThrow(RefusedBatch);

    const diskError = new Error("the disk is gone");
    const failingStore = newStore(
      new (class extends BlobsBackend {
        override get = () => Promise.reject(diskError);
        override has = () => Promise.reject(diskError);
        override put = () => Promise.reject(diskError);
      })(memoryDatabases()),
    );
    await expect(failingStore.commit(batchOf([note], anything.blobs))).rejects.toBe(diskError);
    await expect(failingStore.commit(batchOf([note], [image, ...anything.blobs]))).rejects.toBe(diskError);
  });

  it("takes a batch whose blobs link to blobs it holds from an earlier write", async () => {
    const store = newStore();
    const image = utf8("an image");
    const first = object({ text: "first", image: new LinkValue(linkOf(image)) });
    await store.commit(batchOf([first], [image, ...anything.blobs]));
    const second = object({ text: "second", image: new LinkValue(linkOf(image)) });
    await store.commit(batchOf([second]));
    expect(await store.get(second.link)).toEqual(second.bytes);
  });

  it("gives the count of blobs it holds once a batch is put, the same count where it held them all", async () => {
    const store = newStore();
    const first = object({ text: "first" });
    const heldCount = await store.commit(batchOf([first], anything.blobs));
    expect(heldCount).toBe((await store.snapshot()).blobCount);
    expect(await store.commit(batchOf([object({ text: "second" })]))).toBe(heldCount + 1);
    expect(await store.commit(batchOf([first], anything.blobs))).toBe(heldCount + 1);
  });

  it("takes a string that is a link as a whole as a string, and does not ask for the blob it names", async () => {
    const store = newStore();
    const commitment = object({ hash: linkOf(utf8("a secret")) });
    await store.commit(batchOf([commitment], anything.blobs));
    expect([...(await store.closure(commitment.link)).keys()].sort()).toEqual(
      [commitment.link, anything.link, rootSchema.link].sort(),
    );
  });

  it("puts each blob in after the blobs it links to", async () => {
    let order: Link<unknown>[] = [];
    const store = newStore(
      new (class extends BlobsBackend {
        override put(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<number> {
          order = [...blobs.keys()];
          return super.put(blobs);
        }
      })(memoryDatabases()),
    );
    const image = utf8("an image");
    const inner = object({ image: new LinkValue(linkOf(image)) });
    const outer = object({ inner: new LinkValue(inner.link) });
    await store.commit(batchOf([outer], [inner.bytes, image, ...anything.blobs]));
    expect(order).toEqual([rootSchema.link, anything.link, linkOf(image), inner.link, outer.link]);
  });

  it("lists each blob after the blobs it links to, and where it was when the blob is written again", async () => {
    const queryable = newQueryable();
    const { store } = queryable;
    const image = utf8("an image");
    const inner = object({ image: new LinkValue(linkOf(image)) });
    const outer = object({ inner: new LinkValue(inner.link) });
    await store.commit(batchOf([inner], [image, ...anything.blobs]));
    await store.commit(batchOf([outer, inner], [image]));
    expect(await heldLinksIn(queryable)).toEqual([
      rootSchema.link,
      anything.link,
      linkOf(image),
      inner.link,
      outer.link,
    ]);
  });

  it("lists the blobs it holds, each once", async () => {
    const queryable = newQueryable();
    const { store } = queryable;
    expect(await heldLinksIn(queryable)).toEqual([]);
    const image = utf8("an image");
    const inner = object({ image: new LinkValue(linkOf(image)) });
    const outer = object({ inner: new LinkValue(inner.link) });
    await store.commit(batchOf([outer], [inner.bytes, image, ...anything.blobs]));
    await store.commit(batchOf([outer], [inner.bytes, image]));
    expect(await heldLinksIn(queryable)).toEqual([
      rootSchema.link,
      anything.link,
      linkOf(image),
      inner.link,
      outer.link,
    ]);
  });

  it("lists among its blobs none that a write dropped or refused", async () => {
    const queryable = newQueryable();
    const { store } = queryable;
    const stray = utf8("led to by nothing written");
    const note = object({ text: "hello" });
    await store.commit(batchOf([note], [stray, ...anything.blobs]));
    const incomplete = object({ image: new LinkValue(linkOf(utf8("held nowhere"))) });
    await expect(store.commit(batchOf([incomplete], [stray]))).rejects.toThrow(RefusedBatch);
    expect(await heldLinksIn(queryable)).toEqual([rootSchema.link, anything.link, note.link]);
  });
});

describe("a snapshot of a store", () => {
  it("gives the blobs the store held as it was taken, and none written since", async () => {
    const store = newStore();
    const [early, late] = [object({ text: "early" }), object({ text: "late" })];
    const earlyCount = await store.commit(batchOf([early], anything.blobs));
    const snapshot = await store.snapshot();
    await store.commit(batchOf([late]));
    expect(snapshot.blobCount).toBe(earlyCount);
    expect(await snapshot.get(early.link)).toEqual(early.bytes);
    expect(await snapshot.get(late.link)).toBeUndefined();
    expect(await store.get(late.link)).toEqual(late.bytes);
  });

  it("gives the closure of a blob it holds, and refuses that of one written since", async () => {
    const store = newStore();
    const image = utf8("an image");
    const early = object({ text: "early", image: new LinkValue(linkOf(image)) });
    const late = object({ text: "late", inner: new LinkValue(early.link) });
    await store.commit(batchOf([early], [image, ...anything.blobs]));
    const snapshot = await store.snapshot();
    await store.commit(batchOf([late]));
    expect(await snapshot.closure(early.link)).toEqual(await store.closure(early.link));
    await expect(snapshot.closure(late.link)).rejects.toThrow(`the snapshot does not hold ${late.link}`);
  });

  it("is of the first so many blobs where it is taken at a count, and of none at 0", async () => {
    const store = newStore();
    const [early, late] = [object({ text: "early" }), object({ text: "late" })];
    const earlyCount = await store.commit(batchOf([early], anything.blobs));
    await store.commit(batchOf([late]));
    const earlier = await store.snapshotAt(earlyCount);
    expect(await earlier.get(early.link)).toEqual(early.bytes);
    expect(await earlier.get(late.link)).toBeUndefined();
    expect(await (await store.snapshotAt(0)).get(early.link)).toBeUndefined();
  });

  it.each([-1, 1.5, Number.NaN])("is refused at %j, which is no count of blobs", async (blobCount) => {
    await expect(newStore().snapshotAt(blobCount)).rejects.toThrow("a snapshot is of a count of blobs");
  });

  it("is refused at a count of more blobs than the store holds", async () => {
    const store = newStore();
    const heldCount = await store.commit(batchOf([object({ text: "held" })], anything.blobs));
    await expect(store.snapshotAt(heldCount + 1)).rejects.toThrow(`it holds ${heldCount}, fewer than ${heldCount + 1}`);
  });
});

describe("the closure of a blob", () => {
  it("holds the blob, the blobs it links to and theirs in turn, its schema and the root schema among them", async () => {
    const store = newStore();
    const image = utf8("an image");
    const inner = object({ image: new LinkValue(linkOf(image)) });
    const outer = object({ inner: new LinkValue(inner.link) });
    await store.commit(batchOf([outer], [inner.bytes, image, ...anything.blobs]));
    const closure = await store.closure(outer.link);
    expect([...closure.keys()].sort()).toEqual(
      [outer.link, inner.link, linkOf(image), anything.link, rootSchema.link].sort(),
    );
    expect(closure.get(inner.link)).toEqual(inner.bytes);
  });

  it("follows no link out of a blob that is not an object", async () => {
    const store = newStore();
    const target = object({ text: "target" });
    const linkUnderItsTag = Uint8Array.of(0xd9, 0x48, 0x6c, 0x58, 0x20, ...digestOf(target.link));
    const bytes = [
      utf8(`see ${target.link}`),
      linkUnderItsTag,
      Uint8Array.of(0x81, ...linkUnderItsTag),
      Uint8Array.of(...object({ received: new LinkValue(target.link) }).bytes, 0),
    ];
    const outer = object({ attachments: bytes.map((blob) => new LinkValue(linkOf(blob))) });
    await store.commit(batchOf([outer], [...bytes, target.bytes, ...anything.blobs]));
    const closure = await store.closure(outer.link);
    expect([...closure.keys()].sort()).toEqual(
      [outer.link, ...bytes.map((blob) => linkOf(blob)), anything.link, rootSchema.link].sort(),
    );
    expect(await store.get(target.link)).toBeUndefined();
  });

  it("is refused when the backend gives other bytes under a link in it", async () => {
    const [inner, other] = [object({ text: "inner" }), object({ text: "other" })];
    const outer = object({ inner: new LinkValue(inner.link) });
    const store = newStore(backendGiving(inner.link, other.link));
    await store.commit(batchOf([outer, other], [inner.bytes, ...anything.blobs]));
    await expect(store.closure(outer.link)).rejects.toThrow(`another blob under ${inner.link}`);
  });

  it("is refused when the backend no longer gives a blob in it", async () => {
    const [inner, absent] = [object({ text: "inner" }), object({ text: "absent" })];
    const outer = object({ inner: new LinkValue(inner.link) });
    const store = newStore(backendGiving(inner.link, absent.link));
    await store.commit(batchOf([outer], [inner.bytes, ...anything.blobs]));
    await expect(store.closure(outer.link)).rejects.toThrow(`the store does not hold ${inner.link}`);
  });

  it("is refused for a link the store does not hold", async () => {
    const { link } = object({ text: "absent" });
    await expect(newStore().closure(link)).rejects.toThrow(`the store does not hold ${link}`);
  });
});
