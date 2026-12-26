import { readClosedCollection } from "@estoc/collection";
import {
  AbsentBlob,
  BareLink,
  type Blob,
  Closure,
  DataObject,
  type DataOf,
  DecodedObject,
  decodeBlob,
  digestOf,
  ExtendedScope,
  encodeObject,
  type Link,
  ObjectValue,
  objectFormat,
  Reference,
  type Scope,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { array, link, optional, schema, string } from "@estoc/schema";
import { assert, describe, expect, expectTypeOf, it } from "vitest";
import { BlobsBackend, committedRootSchema, RefusedBatch, type Snapshot, Store } from "../src/index.ts";
import { memoryDatabase } from "./databases.ts";

const noBlobs: Scope = { get: async () => undefined };

const anything = schema("Anything", {
  text: optional(string()),
  hash: optional(string()),
  image: optional(link()),
  inner: optional(link()),
  received: optional(link()),
  attachments: array(link()),
});
const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
type Anything = DataOf<typeof anything>;
const object = (data: Omit<Anything, "attachments"> & Partial<Pick<Anything, "attachments">>) =>
  encodeObject(anything, { attachments: [], ...data });
const scopeOf = (...blobs: Blob[]) => new ExtendedScope(noBlobs, blobs);
/** why: written of links alone and read of the blobs given, so that an object links to what it does not read. */
const objectReading = (data: ValueMap, ...blobs: Blob[]) =>
  new TaggedObject(
    new DecodedObject(objectFormat.encode(new ObjectValue(anything.link, { attachments: [], ...data }))),
    scopeOf(...blobs),
  );

const linkHex = (target: Link<unknown>) => `da656f66215820${Buffer.from(digestOf(target)).toString("hex")}`;
const bytesOfHex = (hex: string) => Uint8Array.from(Buffer.from(hex, "hex"));
const blobOfHex = (hex: string) => decodeBlob(bytesOfHex(hex));
const objectOfHex = (hex: string) => new DecodedObject(bytesOfHex(hex));

const newStore = (backend = new BlobsBackend(memoryDatabase())) => new Store(backend);
const sortedLinksOf = (blobs: Iterable<Blob>) => Array.from(blobs, ({ link }) => link).toSorted();
const rootsTold = async (snapshot: Snapshot) =>
  Array.from((await snapshot.readRoots()).members.values(), ({ data }) => [data.root.link, data.revision]);
const linksOfClosureAt = async (store: Store, link: Link<unknown>) => [
  ...(await Closure.readFrom(await (await store.snapshot()).readObject(link))).blobs.keys(),
];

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
    await store.commit({ roots: [object({ image: Reference.fromBlob(image) })] });
    expect(await store.get(image.link)).toEqual(image);
    expect(await store.get(utf8("never written").link)).toBeUndefined();
  });

  it("refuses to give a blob when its backend gives other bytes under the link", async () => {
    const [keptObject, other] = [object({ text: "kept" }), object({ text: "other" })];
    const store = newStore(backendGiving(keptObject.link, other.link));
    await store.commit({ roots: [keptObject, other] });
    await expect(store.get(keptObject.link)).rejects.toThrow(`the blob given for ${keptObject.link} is another blob`);
  });

  it("keeps the roots of a batch and the blobs they link to directly or indirectly, and no other blob that a root reads", async () => {
    const store = newStore();
    const image = utf8("an image");
    const stray = utf8("led to by nothing written");
    const inner = object({ image: Reference.fromBlob(image) });
    const outer = objectReading({ inner: new BareLink(inner.link) }, inner, image, stray, anything, schemaRoot);
    await store.commit({ roots: [outer] });
    expect((await linksOfClosureAt(store, outer.link)).sort()).toEqual(
      [outer.link, inner.link, image.link, anything.link, schemaRoot.link].sort(),
    );
    expect(await store.get(stray.link)).toBeUndefined();
  });

  it("keeps an object that reads nothing once it is read by its schema, with the schema", async () => {
    const store = newStore();
    const note = new DataObject(objectReading({ text: "hello" }), anything);
    await store.commit({ roots: [note] });
    expect((await linksOfClosureAt(store, note.link)).sort()).toEqual(
      [note.link, anything.link, schemaRoot.link].sort(),
    );
  });

  it("refuses a batch in which an object links to a blob that neither it reads nor the store holds, and keeps none of it", async () => {
    const store = newStore();
    const image = utf8("held nowhere");
    const note = objectReading({ image: new BareLink(image.link) }, anything, schemaRoot);
    const refusal = store.commit({ roots: [object({ text: "kept with it" }), note] });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(
      `${note.link} links to ${image.link}, which it does not read and the store does not hold`,
    );
    const noteWithoutSchema = objectReading({ text: "hello" });
    await expect(store.commit({ roots: [noteWithoutSchema] })).rejects.toThrow(
      `${noteWithoutSchema.link} links to ${anything.link}`,
    );
    expect((await store.snapshot()).revision).toBe(0);
  });

  describe("given two roots of one schema, of which one reads the schema", () => {
    const withSchema = object({ text: "milk" });
    const withoutSchema = objectReading({ text: "bread" });
    const orders = [
      ["first", [withSchema, withoutSchema]],
      ["last", [withoutSchema, withSchema]],
    ] as const;

    it.for(orders)("refuses the batch, and keeps none of it, where that one comes %s", async ([, roots]) => {
      const store = newStore();
      await expect(store.commit({ roots })).rejects.toThrow(
        `${withoutSchema.link} links to ${anything.link}, which it does not read and the store does not hold`,
      );
      expect((await store.snapshot()).revision).toBe(0);
    });

    it.for(orders)("keeps both where it holds the schema and that one comes %s", async ([, roots]) => {
      const store = newStore();
      await store.commit({ roots: [anything] });
      await store.commit({ roots });
      for (const { link } of roots) expect(await store.get(link)).toBeDefined();
    });
  });

  describe("given an object whose data is in many arrays", () => {
    const image = utf8("an image");
    const hexNestedBy = (depth: number) =>
      `da656f663f82${linkHex(anything.link)}${"81".repeat(depth)}${linkHex(image.link)}`;

    it("refuses a batch without what it links to where it reads as an object, and keeps that in its closure", async () => {
      const store = newStore();
      const deep = objectOfHex(hexNestedBy(253));
      const pointerTo = (...blobs: Blob[]) =>
        object({ inner: Reference.fromBlob(new TaggedObject(deep, scopeOf(...blobs, anything, schemaRoot))) });
      await expect(store.commit({ roots: [pointerTo()] })).rejects.toThrow(`${deep.link} links to ${image.link}`);
      const pointer = pointerTo(image);
      await store.commit({ roots: [pointer] });
      for (let read = 0; read < 2; read++) expect(await linksOfClosureAt(store, pointer.link)).toContain(image.link);
    });

    it("keeps it as bytes, without what it links to, where it nests too deep to read as an object, each time it is read", async () => {
      const store = newStore();
      const deep = blobOfHex(hexNestedBy(10_000));
      const pointer = object({ inner: Reference.fromBlob(deep) });
      await store.commit({ roots: [pointer] });
      for (let read = 0; read < 2; read++) {
        const closure = await linksOfClosureAt(store, pointer.link);
        expect(closure).toContain(deep.link);
        expect(closure).not.toContain(image.link);
      }
    });
  });

  it("adds no blob to a batch: it refuses one that leaves out the schema root, and takes one that gives it", async () => {
    const store = newStore();
    const note = object({ text: "hello" });
    await expect(store.commit({ roots: [new TaggedObject(note, scopeOf(anything))] })).rejects.toThrow(
      `${anything.link} links to ${schemaRoot.link}, which it does not read and the store does not hold`,
    );
    expect((await store.snapshot()).revision).toBe(0);
    await store.commit({ roots: [new TaggedObject(note, scopeOf(anything, schemaRoot))] });
    expect((await store.snapshot()).revision).toBe(1);
  });

  it("passes on a backend's own failure as it is", async () => {
    const note = object({ text: "hello", image: Reference.fromBlob(utf8("an image")) });
    const diskError = new Error("the disk is gone");
    const failingStore = newStore(
      new (class extends BlobsBackend {
        override get = () => Promise.reject(diskError);
        override has = () => Promise.reject(diskError);
        override put = () => Promise.reject(diskError);
      })(memoryDatabase()),
    );
    await expect(failingStore.commit({ roots: [note] })).rejects.toBe(diskError);
  });

  it("gives the revision it is at once a batch is put, the same one where the batch gives no root that it lacks", async () => {
    const store = newStore();
    const first = object({ text: "first" });
    const revision = await store.commit({ roots: [first] });
    expect(revision).toBe((await store.snapshot()).revision);
    expect(await store.commit({ roots: [object({ text: "second" })] })).toBe(revision + 1);
    expect(await store.commit({ roots: [first] })).toBe(revision + 1);
  });

  it("takes a string that is a link as a whole as a string, and does not ask for the blob it names", async () => {
    const store = newStore();
    const commitment = object({ hash: utf8("a secret").link });
    await store.commit({ roots: [commitment] });
    expect((await linksOfClosureAt(store, commitment.link)).sort()).toEqual(
      [commitment.link, anything.link, schemaRoot.link].sort(),
    );
  });

  it("asks an object for no blob that it holds already, nor for what that one links to", async () => {
    const store = newStore();
    const held = object({ image: Reference.fromBlob(utf8("an image")) });
    await store.commit({ roots: [held] });
    const unread = new TaggedObject(held, {
      get: () => {
        throw new Error("the store reads a blob that it holds");
      },
    });
    const reply = object({ inner: Reference.fromBlob(unread) });
    await store.commit({ roots: [unread, reply] });
    expect(await store.get(reply.link)).toMatchObject({ bytes: reply.bytes });
  });

  it("takes an object that links to a blob it holds, which the object does not read", async () => {
    const store = newStore();
    const held = object({ text: "held" });
    await store.commit({ roots: [held] });
    const reply = objectReading({ inner: new BareLink(held.link) });
    await store.commit({ roots: [reply] });
    expect(await store.get(reply.link)).toMatchObject({ bytes: reply.bytes });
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
    const earlyRevision = await store.commit({ roots: [early] });
    const snapshot = await store.snapshot();
    await store.commit({ roots: [late] });
    expect(snapshot.revision).toBe(earlyRevision);
    expect(await snapshot.get(early.link)).toMatchObject({ bytes: early.bytes });
    expect(await snapshot.get(late.link)).toBeUndefined();
    expect(await store.get(late.link)).toMatchObject({ bytes: late.bytes });
  });

  it("is of the blobs written up to the revision it is taken at, and of none at 0", async () => {
    const store = newStore();
    const [early, late] = [object({ text: "early" }), object({ text: "late" })];
    const earlyRevision = await store.commit({ roots: [early] });
    await store.commit({ roots: [late] });
    const earlier = await store.snapshotAt(earlyRevision);
    expect(await earlier.get(early.link)).toMatchObject({ bytes: early.bytes });
    expect(await earlier.get(late.link)).toBeUndefined();
    expect(await (await store.snapshotAt(0)).get(early.link)).toBeUndefined();
  });

  it("has as its roots a row for each root the store was given up to its revision, beside the revision that made it one", async () => {
    const store = newStore();
    const [early, late] = [object({ text: "early" }), object({ text: "late" })];
    const earlyRevision = await store.commit({ roots: [early] });
    const lateRevision = await store.commit({ roots: [late, early] });
    expect(await rootsTold(await store.snapshotAt(0))).toEqual([]);
    expect(await rootsTold(await store.snapshotAt(earlyRevision))).toEqual([[early.link, earlyRevision]]);
    expect(await rootsTold(await store.snapshot())).toHaveLength(2);
    expect(await rootsTold(await store.snapshot())).toEqual(
      expect.arrayContaining([
        [early.link, earlyRevision],
        [late.link, lateRevision],
      ]),
    );
  });

  describe("of a root that links to an object, which links to a plain blob, and of a root apart since later", () => {
    const plain = utf8("plain");
    const near = object({ image: Reference.fromBlob(plain) });
    const far = object({ inner: Reference.fromBlob(near) });
    const apart = object({ text: "apart" });

    async function snapshotsGiven(): Promise<{ earlier: Snapshot; later: Snapshot }> {
      const store = newStore();
      const earlierRevision = await store.commit({ roots: [far] });
      await store.commit({ roots: [apart] });
      return { earlier: await store.snapshotAt(earlierRevision), later: await store.snapshot() };
    }

    it("has as its blobs its roots, their schema and the blobs held at its revision, which are those its roots reach", async () => {
      const { earlier, later } = await snapshotsGiven();
      const roots = await earlier.readRoots();
      const blobsOfRows = [...roots.members.values(), committedRootSchema, schemaRoot];
      expect(sortedLinksOf((await earlier.readBlobs()).members.values())).toEqual(
        sortedLinksOf([...blobsOfRows, far, near, plain, anything]),
      );
      for (const snapshot of [earlier, later])
        expect(sortedLinksOf((await snapshot.readBlobs()).members.values())).toEqual(
          sortedLinksOf((await (await readClosedCollection(await snapshot.readRoots())).readBlobs()).members.values()),
        );
    });

    it("gives each of its blobs for its link, and none for a root since later or for the row of one", async () => {
      const { earlier, later } = await snapshotsGiven();
      for (const link of (await earlier.readBlobs()).members.keys())
        expect(await earlier.get(link)).toMatchObject({ link });
      const rowsOfEarlier = await earlier.readRoots();
      const rowsOfLater = [...(await later.readRoots()).members.values()];
      const rowOfApart = rowsOfLater.find(({ link }) => !rowsOfEarlier.members.has(link));
      assert.exists(rowOfApart);
      expect(await earlier.get(apart.link)).toBeUndefined();
      expect(await earlier.get(rowOfApart.link)).toBeUndefined();
    });

    it("gives its roots and its blobs as objects that read their closures", async () => {
      const { earlier } = await snapshotsGiven();
      const [rowOfFar] = (await earlier.readRoots()).members.values();
      assert.exists(rowOfFar);
      const closureOfRow = sortedLinksOf([rowOfFar, committedRootSchema, schemaRoot, far, near, plain, anything]);
      expect(sortedLinksOf((await Closure.readFrom(rowOfFar)).blobs.values())).toEqual(closureOfRow);
      expect(sortedLinksOf((await Closure.readFrom(await earlier.readObject(rowOfFar.link))).blobs.values())).toEqual(
        closureOfRow,
      );
      for (const farGiven of [await earlier.get(far.link), (await earlier.readBlobs()).members.get(far.link)]) {
        assert.instanceOf(farGiven, TaggedObject);
        expect(sortedLinksOf((await Closure.readFrom(farGiven)).blobs.values())).toEqual(
          sortedLinksOf([far, near, plain, anything, schemaRoot]),
        );
      }
    });
  });

  it("has no blob at revision 0, where it gives none for the schema of its rows either", async () => {
    const snapshot = await newStore().snapshotAt(0);
    expect((await snapshot.readBlobs()).members.size).toBe(0);
    expect(await snapshot.get(committedRootSchema.link)).toBeUndefined();
  });

  it.each([-1, 1.5, Number.NaN])("is refused at %j, which is no revision", async (revision) => {
    await expect(newStore().snapshotAt(revision)).rejects.toThrow("a snapshot is at a revision");
  });

  it("is refused at a revision past that of the store", async () => {
    const store = newStore();
    const revision = await store.commit({ roots: [object({ text: "held" })] });
    await expect(store.snapshotAt(revision + 1)).rejects.toThrow(
      `the store is at revision ${revision}, and has no revision ${revision + 1}`,
    );
  });
});

describe("an object read of a snapshot", () => {
  it("reads what it links to of the snapshot, an object among them as one that does so in turn", async () => {
    const store = newStore();
    const image = utf8("an image");
    const inner = object({ image: Reference.fromBlob(image) });
    const outer = object({ inner: Reference.fromBlob(inner) });
    await store.commit({ roots: [outer] });
    const readOuter = await (await store.snapshot()).readObject(outer.link);
    expect(readOuter).toMatchObject({ bytes: outer.bytes });
    const readInner = await readOuter.readLinkedBlob(inner.link);
    assert.instanceOf(readInner, TaggedObject);
    expect(await readInner.readLinkedBlob(image.link)).toEqual(image);
  });

  it("is kept by another store with its closure, which that store reads of the snapshot", async () => {
    const store = newStore();
    const outer = object({ inner: Reference.fromBlob(object({ image: Reference.fromBlob(utf8("an image")) })) });
    await store.commit({ roots: [outer] });
    const otherStore = newStore();
    await otherStore.commit({ roots: [await (await store.snapshot()).readObject(outer.link)] });
    expect(await linksOfClosureAt(otherStore, outer.link)).toEqual(await linksOfClosureAt(store, outer.link));
  });

  it("reads the same closure, whatever the store comes to hold after", async () => {
    const store = newStore();
    const early = object({ text: "early", image: Reference.fromBlob(utf8("an image")) });
    await store.commit({ roots: [early] });
    const readEarly = await (await store.snapshot()).readObject(early.link);
    const { blobs } = await Closure.readFrom(readEarly);
    await store.commit({ roots: [object({ text: "late", inner: Reference.fromBlob(readEarly) })] });
    expect((await Closure.readFrom(readEarly)).blobs).toEqual(blobs);
  });

  it("is refused at a link the store came to hold after the snapshot", async () => {
    const store = newStore();
    const snapshot = await store.snapshot();
    const late = object({ text: "late" });
    await store.commit({ roots: [late] });
    await expect(snapshot.readObject(late.link)).rejects.toThrow(new AbsentBlob(late.link).message);
  });

  it("is refused at a blob that is not an object", async () => {
    const store = newStore();
    const image = utf8("an image");
    await store.commit({ roots: [object({ image: Reference.fromBlob(image) })] });
    const snapshot = await store.snapshot();
    expect(await snapshot.get(image.link)).toEqual(image);
    await expect(snapshot.readObject(image.link)).rejects.toThrow();
  });
});

describe("a blob read of a snapshot", () => {
  it("is an object that reads what it links to of the snapshot, where its bytes are an object", async () => {
    const store = newStore();
    const image = utf8("an image");
    const note = object({ image: Reference.fromBlob(image) });
    await store.commit({ roots: [note] });
    const readNote = await (await store.snapshot()).readBlob(note.link);
    assert.instanceOf(readNote, TaggedObject);
    expect(await readNote.readLinkedBlob(image.link)).toEqual(image);
  });

  it("is the blob as the store gives it, where its bytes are no object", async () => {
    const store = newStore();
    const image = utf8("an image");
    await store.commit({ roots: [object({ image: Reference.fromBlob(image) })] });
    const readImage = await (await store.snapshot()).readBlob(image.link);
    expect(readImage).toEqual(image);
    expect(readImage).not.toBeInstanceOf(TaggedObject);
  });

  it("is refused at a link the snapshot does not hold, by an error that has the link", async () => {
    const { link } = object({ text: "absent" });
    const reading = (await newStore().snapshot()).readBlob(link);
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link });
  });
});

describe("the blobs that a snapshot does not hold of the closure of an object", () => {
  const image = utf8("an image");
  const held = object({ text: "held", image: Reference.fromBlob(image) });

  it("are the object and those it reads, and none that an object the snapshot holds links to", async () => {
    const store = newStore();
    await store.commit({ roots: [held] });
    const attachment = utf8("an attachment");
    const given = objectReading(
      { inner: new BareLink(held.link), attachments: [new BareLink(attachment.link)] },
      attachment,
      utf8("led to by nothing given"),
    );
    const unheldBlobs = await (await store.snapshot()).readUnheldBlobs(given);
    expect(unheldBlobs.map(({ link }) => link).sort()).toEqual([given.link, attachment.link].sort());
  });

  it("are refused as a batch is where the object links to a blob that neither it nor the snapshot holds", async () => {
    const store = newStore();
    const snapshot = await store.snapshot();
    await store.commit({ roots: [held] });
    const reply = objectReading({ inner: new BareLink(held.link) }, anything, schemaRoot);
    const refusal = snapshot.readUnheldBlobs(reply);
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(
      `${reply.link} links to ${held.link}, which it does not read and the store does not hold`,
    );
  });
});

describe("the closure of an object read of a store", () => {
  it("holds the object, the blobs it links to and theirs in turn, its schema and the schema root among them", async () => {
    const store = newStore();
    const image = utf8("an image");
    const inner = object({ image: Reference.fromBlob(image) });
    const outer = object({ inner: Reference.fromBlob(inner) });
    await store.commit({ roots: [outer] });
    const { blobs } = await Closure.readFrom(await (await store.snapshot()).readObject(outer.link));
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
      decodeBlob(Uint8Array.of(...object({ received: Reference.fromBlob(target) }).bytes, 0)),
    ];
    const outer = object({ attachments: blobs.map((blob) => Reference.fromBlob(blob)) });
    await store.commit({ roots: [outer] });
    expect((await linksOfClosureAt(store, outer.link)).sort()).toEqual(
      [outer.link, ...blobs.map((blob) => blob.link), anything.link, schemaRoot.link].sort(),
    );
    expect(await store.get(target.link)).toBeUndefined();
  });

  it("is refused when the backend gives other bytes under a link in it", async () => {
    const [inner, other] = [object({ text: "inner" }), object({ text: "other" })];
    const outer = object({ inner: Reference.fromBlob(inner) });
    const store = newStore(backendGiving(inner.link, other.link));
    await store.commit({ roots: [outer, other] });
    await expect(linksOfClosureAt(store, outer.link)).rejects.toThrow(`the blob given for ${inner.link}`);
  });

  it("is refused when the backend no longer gives a blob in it", async () => {
    const [inner, absent] = [object({ text: "inner" }), object({ text: "absent" })];
    const outer = object({ inner: Reference.fromBlob(inner) });
    const store = newStore(backendGiving(inner.link, absent.link));
    await store.commit({ roots: [outer] });
    await expect(linksOfClosureAt(store, outer.link)).rejects.toThrow(new AbsentBlob(inner.link).message);
  });
});
