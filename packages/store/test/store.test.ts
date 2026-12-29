import { getEventListeners } from "node:events";
import { setImmediate } from "node:timers/promises";
import { computeCollectionName, readClosedCollection } from "@estoc/collection";
import {
  AbsentBlob,
  type Blob,
  Closure,
  type DataWithTargetsOf,
  DecodedObject,
  decodeBlob,
  digestOf,
  emptyScope,
  encodeObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  Scope,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { array, link, optional, schema, string } from "@estoc/schema";
import { assert, describe, expect, expectTypeOf, it } from "vitest";
import { BlobsBackend, Store } from "../src/index.ts";
import { memoryDatabase } from "./databases.ts";

const anything = schema("Anything", {
  text: optional(string()),
  hash: optional(string()),
  image: optional(link()),
  inner: optional(link()),
  received: optional(link()),
  attachments: array(link()),
});
const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
type Anything = DataWithTargetsOf<typeof anything>;
const object = (data: Omit<Anything, "attachments"> & Partial<Pick<Anything, "attachments">>) =>
  encodeObject(anything, { attachments: [], ...data });
const scopeOf = (...blobs: Blob[]) => emptyScope.readExtended(blobs);
/** must: `scope` gives the schema `anything` and each blob that `data` links to. */
const objectReading = (data: ValueMap, scope: Scope) =>
  new TaggedObject(
    new DecodedObject(objectFormat.encode(new ObjectValue(anything.link, { attachments: [], ...data }))),
    scope,
  );

const linkHex = (target: Link<unknown>) => `da656f66215820${Buffer.from(digestOf(target)).toString("hex")}`;
const bytesOfHex = (hex: string) => Uint8Array.from(Buffer.from(hex, "hex"));
const blobOfHex = (hex: string) => decodeBlob(bytesOfHex(hex));
const objectOfHex = (hex: string) => new DecodedObject(bytesOfHex(hex));

const newStore = (backend = new BlobsBackend(memoryDatabase())) => new Store(backend);
const linksOfClosureAt = async (store: Store, link: Link<unknown>) => [
  ...(await Closure.readFrom(await (await store.snapshot()).readObject(link))).blobs.keys(),
];

const linksOf = (blobs: Iterable<Blob>) => Array.from(blobs, ({ link }) => link);
const nameOf = (...roots: Blob[]) => computeCollectionName(linksOf(roots));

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
    await store.commit({ roots: [object({ image })] });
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
    const inner = object({ image });
    const outer = objectReading(
      { inner: new LinkValue(inner.link) },
      await scopeOf(inner, image, stray, anything, schemaRoot),
    );
    await store.commit({ roots: [outer] });
    expect((await linksOfClosureAt(store, outer.link)).sort()).toEqual(
      [outer.link, inner.link, image.link, anything.link, schemaRoot.link].sort(),
    );
    expect(await store.get(stray.link)).toBeUndefined();
  });

  it("keeps none of a batch in which a root fails to read a blob that it links to", async () => {
    const store = newStore();
    const image = utf8("an image");
    const failure = new Error("the image is not read");
    const scope = await scopeOf(anything, schemaRoot);
    const scopeFailingAtImage = new Scope(async (link) => {
      if (link === image.link) throw failure;
      return scope.get(link);
    });
    const note = objectReading({ image: new LinkValue(image.link) }, scopeFailingAtImage);
    await expect(store.commit({ roots: [object({ text: "kept with it" }), note] })).rejects.toBe(failure);
    expect((await store.snapshot()).revision).toBe(0);
  });

  describe("given an object whose data is in many arrays", () => {
    const image = utf8("an image");
    const hexNestedBy = (depth: number) =>
      `da656f663f82${linkHex(anything.link)}${"81".repeat(depth)}${linkHex(image.link)}`;

    it("keeps what it links to in its closure where it reads as an object, each time it is read", async () => {
      const store = newStore();
      const deep = new TaggedObject(objectOfHex(hexNestedBy(253)), await scopeOf(image, anything, schemaRoot));
      const pointer = object({ inner: deep });
      await store.commit({ roots: [pointer] });
      for (let read = 0; read < 2; read++) expect(await linksOfClosureAt(store, pointer.link)).toContain(image.link);
    });

    it("keeps it as bytes, without what it links to, where it nests too deep to read as an object, each time it is read", async () => {
      const store = newStore();
      const deep = blobOfHex(hexNestedBy(10_000));
      const pointer = object({ inner: deep });
      await store.commit({ roots: [pointer] });
      for (let read = 0; read < 2; read++) {
        const closure = await linksOfClosureAt(store, pointer.link);
        expect(closure).toContain(deep.link);
        expect(closure).not.toContain(image.link);
      }
    });
  });

  it("passes on a backend's own failure as it is", async () => {
    const note = object({ text: "hello", image: utf8("an image") });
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
    const held = object({ image: utf8("an image") });
    await store.commit({ roots: [held] });
    const scopeNotAsked = new Scope(() => {
      throw new Error("the store reads a blob that it holds");
    });
    const unread = new TaggedObject(held, scopeNotAsked);
    const reply = object({ inner: unread });
    await store.commit({ roots: [unread, reply] });
    expect(await store.get(reply.link)).toMatchObject({ bytes: reply.bytes });
  });

  it("takes an object that reads of it what the object links to", async () => {
    const store = newStore();
    const held = object({ text: "held" });
    await store.commit({ roots: [held] });
    const reply = objectReading({ inner: new LinkValue(held.link) }, (await store.snapshot()).scope);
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

  it("reads the roots the store was given up to its revision, each as an object that reads its closure", async () => {
    const store = newStore();
    const [early, late] = [object({ text: "early" }), object({ text: "late", image: utf8("an image") })];
    const earlyRevision = await store.commit({ roots: [early] });
    await store.commit({ roots: [late, early] });
    expect(linksOf(await (await store.snapshotAt(0)).readRoots())).toEqual([]);
    expect(linksOf(await (await store.snapshotAt(earlyRevision)).readRoots())).toEqual([early.link]);
    const roots = await (await store.snapshot()).readRoots();
    expect(linksOf(roots).toSorted()).toEqual([early.link, late.link].toSorted());
    for (const root of roots)
      expect([...(await Closure.readFrom(root)).blobs.keys()]).toEqual(await linksOfClosureAt(store, root.link));
  });

  it("is a closed collection, with the blobs of the one read of its roots and none written since", async () => {
    const store = newStore();
    const [image, inner] = [utf8("an image"), object({ text: "inner" })];
    const outer = object({ image, inner });
    await store.commit({ roots: [outer] });
    const snapshot = await store.snapshot();
    await store.commit({ roots: [object({ text: "late" })] });
    const links = linksOf(await snapshot.readBlobs());
    expect(links.toSorted()).toEqual(
      linksOf(await (await readClosedCollection(await snapshot.readRoots())).readBlobs()).toSorted(),
    );
    expect(links.toSorted()).toEqual([outer, inner, image, anything, schemaRoot].map(({ link }) => link).toSorted());
    const readOuter = await snapshot.get(outer.link);
    assert.instanceOf(readOuter, TaggedObject);
    expect([...(await Closure.readFrom(readOuter)).blobs.keys()].toSorted()).toEqual(links.toSorted());
  });

  it("is given for the name of the collection that the store was at, and for no other name", async () => {
    const store = newStore();
    const [first, second] = [object({ text: "first" }), object({ text: "second" })];
    await store.commit({ roots: [first] });
    await store.commit({ roots: [second] });
    for (const [revision, roots] of [[], [first], [second, first]].entries()) {
      const snapshot = await store.snapshotNamed(nameOf(...roots));
      expect(snapshot?.revision).toBe(revision);
      assert.exists(snapshot);
      expect(linksOf(await snapshot.readRoots()).toSorted()).toEqual(linksOf(roots).toSorted());
    }
    for (const name of [nameOf(second), first.link]) expect(await store.snapshotNamed(name)).toBeUndefined();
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

describe("the name of a snapshot", () => {
  const image = utf8("an image");
  const [first, second, third] = [object({ text: "first", image }), object({ text: "second" }), object({ image })];

  it("is that of the collection of its roots, the empty one at revision 0", async () => {
    const store = newStore();
    await store.commit({ roots: [first] });
    await store.commit({ roots: [third, second] });
    const namesByRevision = [nameOf(), nameOf(first), nameOf(first, second, third)];
    for (const [revision, name] of namesByRevision.entries())
      expect(await (await store.snapshotAt(revision)).readName()).toBe(name);
    expect(await (await store.snapshot()).readName()).toBe(namesByRevision.at(-1));
  });

  it("is the same for stores given the same roots in different orders and batches", async () => {
    const [store, another] = [newStore(), newStore()];
    for (const roots of [[first], [second], [third]]) await store.commit({ roots });
    for (const roots of [
      [third, first],
      [first, second],
    ])
      await another.commit({ roots });
    const [snapshot, snapshotOfAnother] = [await store.snapshot(), await another.snapshot()];
    expect(await snapshotOfAnother.readName()).toBe(await snapshot.readName());
    expect([snapshot.revision, snapshotOfAnother.revision]).toEqual([3, 2]);
  });

  it("stays the same for repeats and empty batches, and changes when a held object becomes a root", async () => {
    const store = newStore();
    const outer = object({ inner: first });
    await store.commit({ roots: [outer] });
    await store.commit({ roots: [outer] });
    await store.commit({ roots: [] });
    expect(await (await store.snapshot()).readName()).toBe(nameOf(outer));
    await store.commit({ roots: [first] });
    expect(await (await store.snapshot()).readName()).toBe(nameOf(outer, first));
  });

  it("is of every root, those of batches committed at the same time among them", async () => {
    const store = newStore();
    const revisions = await Promise.all([first, second, third].map((root) => store.commit({ roots: [root] })));
    expect(revisions.toSorted()).toEqual([1, 2, 3]);
    expect(await (await store.snapshot()).readName()).toBe(nameOf(first, second, third));
  });
});

describe("a store asked for a head other than the one named", () => {
  const [first, second] = [object({ text: "first" }), object({ text: "second" })];
  const unabortedSignal = () => new AbortController().signal;

  it("gives its head at once for the name of a collection that it was at before, and for one that it was not at", async () => {
    const store = newStore();
    await store.commit({ roots: [first] });
    await store.commit({ roots: [second] });
    for (const name of [nameOf(), nameOf(first), nameOf(second)])
      expect(await (await store.readHeadOtherThan(name, unabortedSignal())).readName()).toBe(nameOf(first, second));
  });

  it("gives its head for the name of that head once a batch adds a root, and not as one that adds none is committed", async () => {
    const store = newStore();
    await store.commit({ roots: [first] });
    let isGiven = false;
    const head = store.readHeadOtherThan(nameOf(first), unabortedSignal()).then((snapshot) => {
      isGiven = true;
      return snapshot;
    });

    await store.commit({ roots: [first] });
    await store.commit({ roots: [] });
    await setImmediate();
    expect(isGiven).toBe(false);
    await store.commit({ roots: [second] });
    expect(await (await head).readName()).toBe(nameOf(first, second));
  });

  it("gives each of several that wait the head once a batch adds a root", async () => {
    const store = newStore();
    const heads = [unabortedSignal(), unabortedSignal()].map((signal) => store.readHeadOtherThan(nameOf(), signal));
    await store.commit({ roots: [first] });
    for (const head of heads) expect(await (await head).readName()).toBe(nameOf(first));
  });

  it("gives its head once a batch adds a root through another store of its backend", async () => {
    const backend = new BlobsBackend(memoryDatabase());
    const head = newStore(backend).readHeadOtherThan(nameOf(), unabortedSignal());
    await newStore(backend).commit({ roots: [first] });
    expect(await (await head).readName()).toBe(nameOf(first));
  });

  it("is refused with the reason of its signal once that aborts, and for any name where that had aborted", async () => {
    const store = newStore();
    const controller = new AbortController();
    const head = store.readHeadOtherThan(nameOf(), controller.signal);
    await setImmediate();
    controller.abort();
    await expect(head).rejects.toBe(controller.signal.reason);
    for (const name of [nameOf(), nameOf(first)])
      await expect(store.readHeadOtherThan(name, controller.signal)).rejects.toBe(controller.signal.reason);
  });

  it("is refused where its signal aborts as it reads its head again, though a batch has added a root", async () => {
    let heldRead = Promise.resolve();
    const store = newStore(
      new (class extends BlobsBackend {
        override async revision() {
          await heldRead;
          return super.revision();
        }
      })(memoryDatabase()),
    );
    const controller = new AbortController();
    const refusedHead = store.readHeadOtherThan(nameOf(), controller.signal);
    await setImmediate();

    const release = Promise.withResolvers<void>();
    heldRead = release.promise;
    await store.commit({ roots: [] });
    await store.commit({ roots: [first] });
    await setImmediate();
    controller.abort();
    release.resolve();
    await expect(refusedHead).rejects.toBe(controller.signal.reason);
  });

  it("leaves nothing listening to its signal once it gave a head or was refused", async () => {
    const store = newStore();
    const controller = new AbortController();
    const head = store.readHeadOtherThan(nameOf(), controller.signal);
    await store.commit({ roots: [first] });
    await head;
    expect(getEventListeners(controller.signal, "abort")).toEqual([]);

    const refusedHead = store.readHeadOtherThan(nameOf(first), controller.signal);
    await setImmediate();
    controller.abort();
    await expect(refusedHead).rejects.toBe(controller.signal.reason);
    expect(getEventListeners(controller.signal, "abort")).toEqual([]);
  });
});

describe("an object read of a snapshot", () => {
  it("reads what it links to of the snapshot, an object among them as one that does so in turn", async () => {
    const store = newStore();
    const image = utf8("an image");
    const inner = object({ image });
    const outer = object({ inner });
    await store.commit({ roots: [outer] });
    const readOuter = await (await store.snapshot()).readObject(outer.link);
    expect(readOuter).toMatchObject({ bytes: outer.bytes });
    const readInner = await readOuter.readLinkedBlob(inner.link);
    assert.instanceOf(readInner, TaggedObject);
    expect(await readInner.readLinkedBlob(image.link)).toEqual(image);
  });

  it("is kept by another store with its closure, which that store reads of the snapshot", async () => {
    const store = newStore();
    const outer = object({ inner: object({ image: utf8("an image") }) });
    await store.commit({ roots: [outer] });
    const otherStore = newStore();
    await otherStore.commit({ roots: [await (await store.snapshot()).readObject(outer.link)] });
    expect(await linksOfClosureAt(otherStore, outer.link)).toEqual(await linksOfClosureAt(store, outer.link));
  });

  it("reads the same closure, whatever the store comes to hold after", async () => {
    const store = newStore();
    const early = object({ text: "early", image: utf8("an image") });
    await store.commit({ roots: [early] });
    const readEarly = await (await store.snapshot()).readObject(early.link);
    const { blobs } = await Closure.readFrom(readEarly);
    await store.commit({ roots: [object({ text: "late", inner: readEarly })] });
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
    await store.commit({ roots: [object({ image })] });
    const snapshot = await store.snapshot();
    expect(await snapshot.get(image.link)).toEqual(image);
    await expect(snapshot.readObject(image.link)).rejects.toThrow();
  });
});

describe("a blob read of a snapshot", () => {
  it("is an object that reads what it links to of the snapshot, where its bytes are an object", async () => {
    const store = newStore();
    const image = utf8("an image");
    const note = object({ image });
    await store.commit({ roots: [note] });
    const readNote = await (await store.snapshot()).readBlob(note.link);
    assert.instanceOf(readNote, TaggedObject);
    expect(await readNote.readLinkedBlob(image.link)).toEqual(image);
  });

  it("is the blob as the store gives it, where its bytes are no object", async () => {
    const store = newStore();
    const image = utf8("an image");
    await store.commit({ roots: [object({ image })] });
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

describe("the closure of an object read of a store", () => {
  it("holds the object, the blobs it links to and theirs in turn, its schema and the schema root among them", async () => {
    const store = newStore();
    const image = utf8("an image");
    const inner = object({ image });
    const outer = object({ inner });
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
      decodeBlob(Uint8Array.of(...object({ received: target }).bytes, 0)),
    ];
    const outer = object({ attachments: blobs });
    await store.commit({ roots: [outer] });
    expect((await linksOfClosureAt(store, outer.link)).sort()).toEqual(
      [outer.link, ...blobs.map((blob) => blob.link), anything.link, schemaRoot.link].sort(),
    );
    expect(await store.get(target.link)).toBeUndefined();
  });

  it("is refused when the backend gives other bytes under a link in it", async () => {
    const [inner, other] = [object({ text: "inner" }), object({ text: "other" })];
    const outer = object({ inner });
    const store = newStore(backendGiving(inner.link, other.link));
    await store.commit({ roots: [outer, other] });
    await expect(linksOfClosureAt(store, outer.link)).rejects.toThrow(`the blob given for ${inner.link}`);
  });

  it("is refused when the backend no longer gives a blob in it", async () => {
    const [inner, absent] = [object({ text: "inner" }), object({ text: "absent" })];
    const outer = object({ inner });
    const store = newStore(backendGiving(inner.link, absent.link));
    await store.commit({ roots: [outer] });
    await expect(linksOfClosureAt(store, outer.link)).rejects.toThrow(new AbsentBlob(inner.link).message);
  });
});
