import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  type Closed,
  Collection,
  type CollectionObject,
  collectionSchema,
  encodeCollection,
  readClosedCollectionOf,
} from "@estoc/collection";
import { identitySchema } from "@estoc/identity";
import {
  AbsentLinkedBlob,
  type Blob,
  Closure,
  DataObject,
  decodeBlob,
  emptyScope,
  encodeObject,
  LinkValue,
  objectFitting,
  schemaRoot,
} from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { ActionHost, type InboundObject, inboundSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { readRootLinks } from "../../query/test/links-read.ts";
import { listedAction, receiveBundleFile } from "../src/index.ts";
import {
  appListing,
  clientOf,
  emptyQueryable,
  image,
  note,
  noteBlobs,
  noteSchema,
  queryableOfNote,
  readStoreObject,
} from "./fixtures.ts";

const sortedLinksOf = (blobs: Iterable<Blob>) => Array.from(blobs, (blob) => blob.link).sort();

const readRootCount = async ({ store }: Queryable) => (await (await store.readHead()).readRoots()).size;

const alice = encodeObject(identitySchema, { key: decodeBlob(new TextEncoder().encode("the key of Alice")) });

const readInbound = async ({ store }: Queryable, { link }: LinkValue<InboundObject>) =>
  new DataObject(await (await store.readHead()).readObject(link), inboundSchema);

describe("a client of a runtime", () => {
  it("reads the bundle file of a root as that root with the blobs of its closure, and no other blob that the store holds", async () => {
    const queryable = await queryableOfNote();
    const plainNote = encodeObject(noteSchema, { text: "with no image" });
    await queryable.store.commit({ roots: [plainNote], at: 0 });

    const client = clientOf(queryable);
    const bundle = decodeBundle(await client.bundleFileOf(await readStoreObject(client, plainNote.link, noteSchema)));
    expect(bundle.root.link).toBe(plainNote.link);
    expect(sortedLinksOf(bundle.blobs)).toEqual(sortedLinksOf([plainNote, noteSchema, schemaRoot]));
  });

  it("reads the bundle file of a root that it holds with its closure, though the store does not hold it", async () => {
    const plainNote = encodeObject(noteSchema, { text: "with no image" });
    const bundle = decodeBundle(await clientOf(emptyQueryable()).bundleFileOf(plainNote));
    expect(bundle.root.link).toBe(plainNote.link);
    expect(sortedLinksOf(bundle.blobs)).toEqual(sortedLinksOf([plainNote, noteSchema, schemaRoot]));
  });

  it("reads the bundle file of a root that links to an object read of the store and to one that it wrote, whichever of the two fields is written first", async () => {
    const client = clientOf(await queryableOfNote());
    const writtenSchema = schema("Written On The Page", { text: string() });
    const pageNote = encodeObject(writtenSchema, { text: "the store does not hold it" });
    const storeNote = await client.readObject(note.link);
    const pairSchema = schema("Pair", { storeNote: link(), pageNote: link() });

    for (const data of [
      { storeNote, pageNote },
      { pageNote, storeNote },
    ]) {
      const pair = encodeObject(pairSchema, data);
      const bundle = decodeBundle(await client.bundleFileOf(pair));
      expect(bundle.root.link).toBe(pair.link);
      expect(sortedLinksOf(bundle.blobs)).toEqual(
        sortedLinksOf([pair, pairSchema, pageNote, writtenSchema, ...noteBlobs]),
      );
    }
  });

  it("is refused the bundle file of a root whose closure holds a Secret, which it reads as a blob", async () => {
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32).fill(1) });
    const keeper = encodeObject(noteSchema, { text: "links to a secret", image: secret });
    const queryable = emptyQueryable();
    await queryable.store.commit({ roots: [keeper], at: 0 });

    const client = clientOf(queryable);
    await expect(client.bundleFileOf(await readStoreObject(client, keeper.link, noteSchema))).rejects.toThrow(
      `${secret.link} is a Secret, which is not sent`,
    );
    expect((await client.readBlob(secret.link)).bytes).toEqual(secret.bytes);
  });
});

const coverSchema = schema("Cover", { of: link() });
const cover = encodeObject(coverSchema, { of: note });

async function readCollectionFile(file: Uint8Array): Promise<Closed<Collection<Blob>>> {
  const object = objectFitting(await decodeBundle(file).readRootOver(emptyScope), collectionSchema);
  assert.exists(object);
  return readClosedCollectionOf(object);
}

describe("the bundle file that a client reads of a collection object", () => {
  it("is read with no other blob held as the roots under the name written, which reach a linked object whether or not it is a root too", async () => {
    const queryable = emptyQueryable();
    await queryable.store.commit({ roots: [cover], at: 0 });
    const client = clientOf(queryable);
    const [storeCover, storeNote] = [await client.readObject(cover.link), await client.readObject(note.link)];

    const writtenObjects: CollectionObject[] = [];
    for (const roots of [[storeCover], [storeCover, storeNote]]) {
      const object = encodeCollection(new Collection(roots));
      const collection = await readCollectionFile(await client.bundleFileOf(object));
      expect(sortedLinksOf(await collection.readRoots())).toEqual(sortedLinksOf(roots));
      expect(await collection.readName()).toBe(object.link);
      expect((await collection.get(note.link))?.bytes).toEqual(note.bytes);
      expect(sortedLinksOf(await collection.readBlobs())).toEqual(sortedLinksOf([cover, coverSchema, ...noteBlobs]));
      writtenObjects.push(object);
    }
    expect(writtenObjects[1]?.link).not.toBe(writtenObjects[0]?.link);
  });

  it("holds once a blob that two of the roots link to", async () => {
    const otherNote = encodeObject(noteSchema, { text: "with the same image", image });
    const object = encodeCollection(new Collection([note, otherNote]));
    const bundle = decodeBundle(await clientOf(emptyQueryable()).bundleFileOf(object));
    expect(bundle.root.link).toBe(object.link);
    expect(sortedLinksOf(bundle.blobs)).toEqual(sortedLinksOf([object, collectionSchema, otherNote, ...noteBlobs]));
  });

  it("is refused where any of the roots reaches a Secret", async () => {
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32).fill(1) });
    const keeper = encodeObject(coverSchema, {
      of: encodeObject(noteSchema, { text: "links to a secret", image: secret }),
    });
    await expect(
      clientOf(emptyQueryable()).bundleFileOf(encodeCollection(new Collection([note, keeper]))),
    ).rejects.toThrow(`${secret.link} is a Secret, which is not sent`);
  });
});

describe("Receive Bundle File", () => {
  it("keeps the root of the file with its closure, and records an Inbound of it, which names no one it was taken from and nothing it came by", async () => {
    const queryable = emptyQueryable();
    const file = encodeBundle(note.link, noteBlobs);

    const { result, roots } = await new ActionHost(queryable, () => 7_000).perform(
      receiveBundleFile,
      encodeObject(receiveBundleFile.requestSchema, { file }),
    );
    expect(result.data.root.link).toBe(note.link);
    const inbound = await readInbound(queryable, result.data.inbound);
    expect(inbound.data).toEqual({ object: new LinkValue(note.link) });
    expect(roots.map(({ link }) => link)).toEqual([inbound.link]);
    expect(await readRootLinks(queryable)).toEqual([inbound.link]);
    expect(
      sortedLinksOf(
        (await Closure.readFrom(await (await queryable.store.readHead()).readObject(note.link))).blobs.values(),
      ),
    ).toEqual(sortedLinksOf(noteBlobs));
  });

  it("records as `from` the identity that the request names, which the store then holds", async () => {
    const queryable = emptyQueryable();
    const { result } = await new ActionHost(queryable, () => 7_000).perform(
      receiveBundleFile,
      encodeObject(receiveBundleFile.requestSchema, { file: encodeBundle(note.link, noteBlobs), from: alice }),
    );
    expect((await readInbound(queryable, result.data.inbound)).data).toEqual({
      from: new LinkValue(alice.link),
      object: new LinkValue(note.link),
    });
    expect(await queryable.store.get(alice.link)).toMatchObject({ bytes: alice.bytes });
  });

  it("records an Inbound of the Collection that is the root of a file, and keeps each of its roots with its closure", async () => {
    const queryable = emptyQueryable();
    const plainNote = encodeObject(noteSchema, { text: "with no image" });
    const object = encodeCollection(new Collection([cover, plainNote]));
    const { result } = await new ActionHost(queryable, () => 7_000).perform(
      receiveBundleFile,
      encodeObject(receiveBundleFile.requestSchema, { file: await clientOf(emptyQueryable()).bundleFileOf(object) }),
    );
    expect(result.data.root.link).toBe(object.link);
    const inbound = await readInbound(queryable, result.data.inbound);
    expect(inbound.data).toEqual({ object: new LinkValue(object.link) });
    const collection = await readClosedCollectionOf(
      new DataObject(await inbound.readLinkedObject(inbound.data.object.link), collectionSchema),
    );
    expect(sortedLinksOf(await collection.readRoots())).toEqual(sortedLinksOf([cover, plainNote]));
    expect(sortedLinksOf(await collection.readBlobs())).toEqual(
      sortedLinksOf([cover, coverSchema, plainNote, ...noteBlobs]),
    );
  });

  it("gives the root of a file that leaves out what the store holds as one that reads its closure, as its result then does", async () => {
    const queryable = await queryableOfNote();
    const laterNote = encodeObject(noteSchema, {
      text: "with the image of the store",
      image,
    });

    const { result } = await new ActionHost(queryable, () => 7_000).perform(
      receiveBundleFile,
      encodeObject(receiveBundleFile.requestSchema, { file: encodeBundle(laterNote.link, [laterNote]) }),
    );
    const root = await result.readLinkedObject(result.data.root.link);
    expect(root.link).toBe(laterNote.link);
    expect((await root.readLinkedBlob(image.link)).bytes).toEqual(image.bytes);
    expect(sortedLinksOf((await Closure.readFrom(result)).blobs.values())).toEqual(
      expect.arrayContaining(sortedLinksOf([laterNote, noteSchema, schemaRoot, image])),
    );
  });

  it("takes the file that a client read of another runtime, and its own client then reads the closure of the root", async () => {
    const giver = clientOf(await queryableOfNote());
    const taker = clientOf(emptyQueryable(), appListing([], [listedAction(receiveBundleFile)]));

    const file = await giver.bundleFileOf(await readStoreObject(giver, note.link, noteSchema));
    const { result } = await taker.perform(receiveBundleFile, { file });
    expect(result.data.root.link).toBe(note.link);
    expect((await taker.readBlob(note.link)).bytes).toEqual(note.bytes);
    expect(await taker.readBlob(image.link)).toEqual(image);
  });

  it("fails for a file that is not a bundle, and writes nothing", async () => {
    const queryable = emptyQueryable();
    const performed = new ActionHost(queryable, () => 7_000).perform(
      receiveBundleFile,
      encodeObject(receiveBundleFile.requestSchema, { file: image.bytes }),
    );
    await expect(performed).rejects.toThrow("the bytes are not a CBOR sequence");
    expect(await readRootCount(queryable)).toBe(0);
  });

  it("fails for a file that leaves out a blob that its root links to and the store does not hold, and writes nothing", async () => {
    const queryable = emptyQueryable();
    const file = encodeBundle(note.link, [note, noteSchema, schemaRoot]);
    const performed = new ActionHost(queryable, () => 7_000).perform(
      receiveBundleFile,
      encodeObject(receiveBundleFile.requestSchema, { file }),
    );
    await expect(performed).rejects.toThrow(new AbsentLinkedBlob(note.link, image.link).message);
    expect(await readRootCount(queryable)).toBe(0);
  });
});

describe("a client of a runtime that is given the action that receives a file", () => {
  it("is told that `from` takes an Identity, and is refused a request whose `from` is a Note, of which nothing is recorded, though the same file is taken with no `from`", async () => {
    const queryable = emptyQueryable();
    const client = clientOf(queryable, appListing([], [listedAction(receiveBundleFile)]));
    const file = await client.bundleFileOf(note);
    const [action] = await client.actions();
    assert.exists(action);
    const { requestSchema, targets } = action;
    expect(requestSchema.link).toBe(receiveBundleFile.requestSchema.link);
    expect(targets.map(({ field, schema }) => [field, schema.link])).toEqual([["from", identitySchema.link]]);

    await expect(client.performEncoded(encodeObject(requestSchema, { file, from: note }))).rejects.toThrow(
      `not to ${identitySchema.link}`,
    );
    expect(await readRootLinks(queryable)).toEqual([]);
    const { commits } = await client.performEncoded(encodeObject(requestSchema, { file }));
    expect(await readRootLinks(queryable)).toEqual([...commits].sort());
  });
});
