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
import { BlobsBackend, type Snapshot, Store } from "../src/index.ts";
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
  ...(await Closure.readFrom(await (await store.readHead()).readObject(link))).blobs.keys(),
];

const linksOf = (blobs: Iterable<Blob>) => Array.from(blobs, ({ link }) => link);
const nameOf = (...roots: Blob[]) => computeCollectionName(linksOf(roots));

async function readSnapshotOfRoots(store: Store, ...roots: Blob[]): Promise<Snapshot> {
  const snapshot = await store.snapshotNamed(nameOf(...roots));
  assert.exists(snapshot);
  return snapshot;
}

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
    await store.commit({ roots: [object({ image })], at: 0 });
    expect(await store.get(image.link)).toEqual(image);
    expect(await store.get(utf8("never written").link)).toBeUndefined();
  });

  it("refuses to give a blob when its backend gives other bytes under the link", async () => {
    const [keptObject, other] = [object({ text: "kept" }), object({ text: "other" })];
    const store = newStore(backendGiving(keptObject.link, other.link));
    await store.commit({ roots: [keptObject, other], at: 0 });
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
    await store.commit({ roots: [outer], at: 0 });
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
    await expect(store.commit({ roots: [object({ text: "kept with it" }), note], at: 0 })).rejects.toBe(failure);
    expect(await (await store.readHead()).readName()).toBe(nameOf());
  });

  describe("given an object whose data is in many arrays", () => {
    const image = utf8("an image");
    const hexNestedBy = (depth: number) =>
      `da656f663f82${linkHex(anything.link)}${"81".repeat(depth)}${linkHex(image.link)}`;

    it("keeps what it links to in its closure where it reads as an object, each time it is read", async () => {
      const store = newStore();
      const deep = new TaggedObject(objectOfHex(hexNestedBy(253)), await scopeOf(image, anything, schemaRoot));
      const pointer = object({ inner: deep });
      await store.commit({ roots: [pointer], at: 0 });
      for (let read = 0; read < 2; read++) expect(await linksOfClosureAt(store, pointer.link)).toContain(image.link);
    });

    it("keeps it as bytes, without what it links to, where it nests too deep to read as an object, each time it is read", async () => {
      const store = newStore();
      const deep = blobOfHex(hexNestedBy(10_000));
      const pointer = object({ inner: deep });
      await store.commit({ roots: [pointer], at: 0 });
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
    await expect(failingStore.commit({ roots: [note], at: 0 })).rejects.toBe(diskError);
  });

  it("takes a string that is a link as a whole as a string, and does not ask for the blob it names", async () => {
    const store = newStore();
    const commitment = object({ hash: utf8("a secret").link });
    await store.commit({ roots: [commitment], at: 0 });
    expect((await linksOfClosureAt(store, commitment.link)).sort()).toEqual(
      [commitment.link, anything.link, schemaRoot.link].sort(),
    );
  });

  it("asks an object for no blob that it holds already, nor for what that one links to", async () => {
    const store = newStore();
    const held = object({ image: utf8("an image") });
    await store.commit({ roots: [held], at: 0 });
    const scopeNotAsked = new Scope(() => {
      throw new Error("the store reads a blob that it holds");
    });
    const unread = new TaggedObject(held, scopeNotAsked);
    const reply = object({ inner: unread });
    await store.commit({ roots: [unread, reply], at: 0 });
    expect(await store.get(reply.link)).toMatchObject({ bytes: reply.bytes });
  });

  it("takes an object that reads of it what the object links to", async () => {
    const store = newStore();
    const held = object({ text: "held" });
    await store.commit({ roots: [held], at: 0 });
    const reply = objectReading({ inner: new LinkValue(held.link) }, (await store.readHead()).scope);
    await store.commit({ roots: [reply], at: 0 });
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
    await store.commit({ roots: [early], at: 0 });
    const snapshot = await store.readHead();
    await store.commit({ roots: [late], at: 0 });
    expect(await snapshot.get(early.link)).toMatchObject({ bytes: early.bytes });
    expect(await snapshot.get(late.link)).toBeUndefined();
    expect(await store.get(late.link)).toMatchObject({ bytes: late.bytes });
  });

  it("given for the name of an earlier collection, is of the blobs written up to it, and of none for that of no root", async () => {
    const store = newStore();
    const [early, late] = [object({ text: "early" }), object({ text: "late" })];
    await store.commit({ roots: [early], at: 0 });
    await store.commit({ roots: [late], at: 0 });
    const earlier = await readSnapshotOfRoots(store, early);
    expect(await earlier.get(early.link)).toMatchObject({ bytes: early.bytes });
    expect(await earlier.get(late.link)).toBeUndefined();
    expect(await (await readSnapshotOfRoots(store)).get(early.link)).toBeUndefined();
  });

  it("reads the roots the store was given, each as an object that reads its closure", async () => {
    const store = newStore();
    const [early, late] = [object({ text: "early" }), object({ text: "late", image: utf8("an image") })];
    await store.commit({ roots: [early], at: 0 });
    await store.commit({ roots: [late, early], at: 0 });
    const roots = await (await store.readHead()).readRoots();
    expect(linksOf(roots).toSorted()).toEqual([early.link, late.link].toSorted());
    for (const root of roots)
      expect([...(await Closure.readFrom(root)).blobs.keys()]).toEqual(await linksOfClosureAt(store, root.link));
  });

  it("is a closed collection, with the blobs of the one read of its roots and none written since", async () => {
    const store = newStore();
    const [image, inner] = [utf8("an image"), object({ text: "inner" })];
    const outer = object({ image, inner });
    await store.commit({ roots: [outer], at: 0 });
    const snapshot = await store.readHead();
    await store.commit({ roots: [object({ text: "late" })], at: 0 });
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
    await store.commit({ roots: [first], at: 0 });
    await store.commit({ roots: [second], at: 0 });
    for (const roots of [[], [first], [second, first]]) {
      const snapshot = await readSnapshotOfRoots(store, ...roots);
      expect(linksOf(await snapshot.readRoots()).toSorted()).toEqual(linksOf(roots).toSorted());
    }
    for (const name of [nameOf(second), first.link]) expect(await store.snapshotNamed(name)).toBeUndefined();
  });
});

describe("the arrivals that a snapshot tells", () => {
  const timesOf = (at: number, ...blobs: Blob[]) => blobs.map(({ link }) => [link, at] as const);

  it("are of each blob that a batch brought in, at the time of that batch", async () => {
    const store = newStore();
    const [image, inner] = [utf8("an image"), object({ text: "inner" })];
    const outer = object({ image, inner });
    await store.commit({ roots: [outer], at: 5 });
    expect(await (await store.readHead()).readArrivals()).toEqual(
      new Map(timesOf(5, outer, inner, image, anything, schemaRoot)),
    );
  });

  it("keep the time of the batch that first brought a blob in, whichever batch brings it again or makes it a root", async () => {
    const store = newStore();
    const [inner, late] = [object({ text: "inner" }), object({ text: "late" })];
    const outer = object({ inner });
    await store.commit({ roots: [outer], at: 5 });
    await store.commit({ roots: [inner, late], at: 9 });
    await store.commit({ roots: [object({ inner: outer })], at: 12 });
    const arrivals = await (await store.readHead()).readArrivals();
    expect([outer, inner, late].map(({ link }) => arrivals.get(link))).toEqual([5, 5, 9]);
  });

  it("are none of a blob brought in since the snapshot was taken, and the same of the others", async () => {
    const store = newStore();
    const [early, late] = [object({ text: "early" }), object({ text: "late" })];
    await store.commit({ roots: [early], at: 5 });
    const snapshot = await store.readHead();
    await store.commit({ roots: [late], at: 9 });
    expect(await snapshot.readArrivals()).toEqual(new Map(timesOf(5, early, anything, schemaRoot)));
    expect(await (await readSnapshotOfRoots(store, early)).readArrivals()).toEqual(await snapshot.readArrivals());
  });

  it("are left as they were by a batch that adds no root, as is the name of the head", async () => {
    const store = newStore();
    const outer = object({ inner: object({ text: "inner" }) });
    await store.commit({ roots: [outer], at: 5 });
    const snapshot = await store.readHead();
    await store.commit({ roots: [outer], at: 9 });
    await store.commit({ roots: [], at: 12 });
    const head = await store.readHead();
    expect(await head.readName()).toBe(await snapshot.readName());
    expect(await head.readArrivals()).toEqual(await snapshot.readArrivals());
  });

  it("are later for what a later batch brought in, where the time of that batch is not later", async () => {
    const store = newStore();
    const [first, second, third, fourth] = ["first", "second", "third", "fourth"].map((text) => object({ text }));
    assert.exists(first);
    assert.exists(second);
    assert.exists(third);
    assert.exists(fourth);
    await store.commit({ roots: [first], at: 5 });
    await store.commit({ roots: [second], at: 5 });
    await store.commit({ roots: [third], at: 2 });
    await store.commit({ roots: [fourth], at: 100 });
    const arrivals = await (await store.readHead()).readArrivals();
    expect([first, second, third, fourth].map(({ link }) => arrivals.get(link))).toEqual([5, 6, 7, 100]);
  });

  it("are none in a store that no batch was committed to", async () => {
    expect(await (await newStore().readHead()).readArrivals()).toEqual(new Map());
  });
});

describe("the name of a snapshot", () => {
  const image = utf8("an image");
  const [first, second, third] = [object({ text: "first", image }), object({ text: "second" }), object({ image })];

  it("is that of the collection of its roots, the empty one before any root, whatever is made a root after", async () => {
    const store = newStore();
    const snapshots = [await store.readHead()];
    for (const roots of [[first], [third, second]]) {
      await store.commit({ roots, at: 0 });
      snapshots.push(await store.readHead());
    }
    expect(await Array.fromAsync(snapshots, (snapshot) => snapshot.readName())).toEqual([
      nameOf(),
      nameOf(first),
      nameOf(first, second, third),
    ]);
  });

  it("is the same for stores given the same roots in different orders and batches", async () => {
    const [store, another] = [newStore(), newStore()];
    for (const roots of [[first], [second], [third]]) await store.commit({ roots, at: 0 });
    for (const roots of [
      [third, first],
      [first, second],
    ])
      await another.commit({ roots, at: 0 });
    expect(await (await another.readHead()).readName()).toBe(await (await store.readHead()).readName());
  });

  it("stays the same for repeats and empty batches, and changes when a held object becomes a root", async () => {
    const store = newStore();
    const outer = object({ inner: first });
    await store.commit({ roots: [outer], at: 0 });
    await store.commit({ roots: [outer], at: 0 });
    await store.commit({ roots: [], at: 0 });
    expect(await (await store.readHead()).readName()).toBe(nameOf(outer));
    await store.commit({ roots: [first], at: 0 });
    expect(await (await store.readHead()).readName()).toBe(nameOf(outer, first));
  });

  it("is of every root, those of batches committed at the same time among them", async () => {
    const store = newStore();
    await Promise.all([first, second, third].map((root) => store.commit({ roots: [root], at: 0 })));
    expect(await (await store.readHead()).readName()).toBe(nameOf(first, second, third));
  });
});

describe("a store asked for a head other than the one named", () => {
  const [first, second] = [object({ text: "first" }), object({ text: "second" })];
  const unabortedSignal = () => new AbortController().signal;

  it("gives its head at once for the name of a collection that it was at before, and for one that it was not at", async () => {
    const store = newStore();
    await store.commit({ roots: [first], at: 0 });
    await store.commit({ roots: [second], at: 0 });
    for (const name of [nameOf(), nameOf(first), nameOf(second)])
      expect(await (await store.readHeadOtherThan(name, unabortedSignal())).readName()).toBe(nameOf(first, second));
  });

  it("gives its head at once for the name of a collection of a root more, and that collection once the root is committed", async () => {
    const store = newStore();
    await store.commit({ roots: [first], at: 0 });
    const head = await store.readHeadOtherThan(nameOf(first, second), unabortedSignal());
    expect(await head.readName()).toBe(nameOf(first));

    const next = store.readHeadOtherThan(await head.readName(), unabortedSignal());
    await store.commit({ roots: [second], at: 0 });
    expect(await (await next).readName()).toBe(nameOf(first, second));
  });

  it("gives its head for the name of that head once a batch adds a root, and not as one that adds none is committed", async () => {
    const store = newStore();
    await store.commit({ roots: [first], at: 0 });
    let isGiven = false;
    const head = store.readHeadOtherThan(nameOf(first), unabortedSignal()).then((snapshot) => {
      isGiven = true;
      return snapshot;
    });

    await store.commit({ roots: [first], at: 0 });
    await store.commit({ roots: [], at: 0 });
    await setImmediate();
    expect(isGiven).toBe(false);
    await store.commit({ roots: [second], at: 0 });
    expect(await (await head).readName()).toBe(nameOf(first, second));
  });

  it("gives each of several that wait the head once a batch adds a root", async () => {
    const store = newStore();
    const heads = [unabortedSignal(), unabortedSignal()].map((signal) => store.readHeadOtherThan(nameOf(), signal));
    await store.commit({ roots: [first], at: 0 });
    for (const head of heads) expect(await (await head).readName()).toBe(nameOf(first));
  });

  it("gives its head once a batch adds a root through another store of its backend", async () => {
    const backend = new BlobsBackend(memoryDatabase());
    const head = newStore(backend).readHeadOtherThan(nameOf(), unabortedSignal());
    await newStore(backend).commit({ roots: [first], at: 0 });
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
    await store.commit({ roots: [], at: 0 });
    await store.commit({ roots: [first], at: 0 });
    await setImmediate();
    controller.abort();
    release.resolve();
    await expect(refusedHead).rejects.toBe(controller.signal.reason);
  });

  it("leaves nothing listening to its signal once it gave a head or was refused", async () => {
    const store = newStore();
    const controller = new AbortController();
    const head = store.readHeadOtherThan(nameOf(), controller.signal);
    await store.commit({ roots: [first], at: 0 });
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
    await store.commit({ roots: [outer], at: 0 });
    const readOuter = await (await store.readHead()).readObject(outer.link);
    expect(readOuter).toMatchObject({ bytes: outer.bytes });
    const readInner = await readOuter.readLinkedBlob(inner.link);
    assert.instanceOf(readInner, TaggedObject);
    expect(await readInner.readLinkedBlob(image.link)).toEqual(image);
  });

  it("is kept by another store with its closure, which that store reads of the snapshot", async () => {
    const store = newStore();
    const outer = object({ inner: object({ image: utf8("an image") }) });
    await store.commit({ roots: [outer], at: 0 });
    const otherStore = newStore();
    await otherStore.commit({ roots: [await (await store.readHead()).readObject(outer.link)], at: 0 });
    expect(await linksOfClosureAt(otherStore, outer.link)).toEqual(await linksOfClosureAt(store, outer.link));
  });

  it("reads the same closure, whatever the store comes to hold after", async () => {
    const store = newStore();
    const early = object({ text: "early", image: utf8("an image") });
    await store.commit({ roots: [early], at: 0 });
    const readEarly = await (await store.readHead()).readObject(early.link);
    const { blobs } = await Closure.readFrom(readEarly);
    await store.commit({ roots: [object({ text: "late", inner: readEarly })], at: 0 });
    expect((await Closure.readFrom(readEarly)).blobs).toEqual(blobs);
  });

  it("is refused at a link the store came to hold after the snapshot", async () => {
    const store = newStore();
    const snapshot = await store.readHead();
    const late = object({ text: "late" });
    await store.commit({ roots: [late], at: 0 });
    await expect(snapshot.readObject(late.link)).rejects.toThrow(new AbsentBlob(late.link).message);
  });

  it("is refused at a blob that is not an object", async () => {
    const store = newStore();
    const image = utf8("an image");
    await store.commit({ roots: [object({ image })], at: 0 });
    const snapshot = await store.readHead();
    expect(await snapshot.get(image.link)).toEqual(image);
    await expect(snapshot.readObject(image.link)).rejects.toThrow();
  });
});

describe("a blob read of a snapshot", () => {
  it("is an object that reads what it links to of the snapshot, where its bytes are an object", async () => {
    const store = newStore();
    const image = utf8("an image");
    const note = object({ image });
    await store.commit({ roots: [note], at: 0 });
    const readNote = await (await store.readHead()).readBlob(note.link);
    assert.instanceOf(readNote, TaggedObject);
    expect(await readNote.readLinkedBlob(image.link)).toEqual(image);
  });

  it("is the blob as the store gives it, where its bytes are no object", async () => {
    const store = newStore();
    const image = utf8("an image");
    await store.commit({ roots: [object({ image })], at: 0 });
    const readImage = await (await store.readHead()).readBlob(image.link);
    expect(readImage).toEqual(image);
    expect(readImage).not.toBeInstanceOf(TaggedObject);
  });

  it("is refused at a link the snapshot does not hold, by an error that has the link", async () => {
    const { link } = object({ text: "absent" });
    const reading = (await newStore().readHead()).readBlob(link);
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
    await store.commit({ roots: [outer], at: 0 });
    const { blobs } = await Closure.readFrom(await (await store.readHead()).readObject(outer.link));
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
    await store.commit({ roots: [outer], at: 0 });
    expect((await linksOfClosureAt(store, outer.link)).sort()).toEqual(
      [outer.link, ...blobs.map((blob) => blob.link), anything.link, schemaRoot.link].sort(),
    );
    expect(await store.get(target.link)).toBeUndefined();
  });

  it("is refused when the backend gives other bytes under a link in it", async () => {
    const [inner, other] = [object({ text: "inner" }), object({ text: "other" })];
    const outer = object({ inner });
    const store = newStore(backendGiving(inner.link, other.link));
    await store.commit({ roots: [outer, other], at: 0 });
    await expect(linksOfClosureAt(store, outer.link)).rejects.toThrow(`the blob given for ${inner.link}`);
  });

  it("is refused when the backend no longer gives a blob in it", async () => {
    const [inner, absent] = [object({ text: "inner" }), object({ text: "absent" })];
    const outer = object({ inner });
    const store = newStore(backendGiving(inner.link, absent.link));
    await store.commit({ roots: [outer], at: 0 });
    await expect(linksOfClosureAt(store, outer.link)).rejects.toThrow(new AbsentBlob(inner.link).message);
  });
});
