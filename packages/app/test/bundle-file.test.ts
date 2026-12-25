import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  type Blob,
  Closure,
  DataObject,
  DecodedObject,
  ExtendedScope,
  encodeObject,
  Reference,
  readObject,
  type Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { inboundSchema, Tasks } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { recordedStatementsIn } from "../../query/test/links-read.ts";
import { wrappedStoreOf } from "../../record/test/stores.ts";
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

const noBlobs: Scope = { get: async () => undefined };

const sortedLinksOf = (blobs: Iterable<Blob>) => Array.from(blobs, (blob) => blob.link).sort();

const revisionOf = async (queryable: Queryable) => (await queryable.store.snapshot()).revision;

describe("a client of a runtime", () => {
  it("reads the bundle file of a root as that root with the blobs of its closure, and no other blob that the store holds", async () => {
    const queryable = await queryableOfNote();
    const plainNote = encodeObject(noteSchema, { text: "with no image" });
    await wrappedStoreOf(queryable.store).commit({ roots: [plainNote] });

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
    const writtenObject = encodeObject(writtenSchema, { text: "the store does not hold it" });
    const storeNote = Reference.fromBlob(await client.readObject(note.link));
    const pageNote = Reference.fromBlob(writtenObject);
    const pairSchema = schema("Pair", { storeNote: link(), pageNote: link() });

    for (const data of [
      { storeNote, pageNote },
      { pageNote, storeNote },
    ]) {
      const pair = encodeObject(pairSchema, data);
      const bundle = decodeBundle(await client.bundleFileOf(pair));
      expect(bundle.root.link).toBe(pair.link);
      expect(sortedLinksOf(bundle.blobs)).toEqual(
        sortedLinksOf([pair, pairSchema, writtenObject, writtenSchema, ...noteBlobs]),
      );
    }
  });

  it("is refused the bundle file of a root that links to a blob which neither it nor the store holds", async () => {
    const client = clientOf(emptyQueryable());
    const noteReadingNoImage = new TaggedObject(
      new DecodedObject(note.bytes),
      new ExtendedScope(noBlobs, [noteSchema, schemaRoot]),
    );
    await expect(client.bundleFileOf(noteReadingNoImage)).rejects.toThrow(`no blob is given for ${image.link}`);
  });

  it("is refused the bundle file of a root whose closure holds a Secret, which it reads as a blob", async () => {
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32).fill(1) });
    const keeper = encodeObject(noteSchema, { text: "links to a secret", image: Reference.fromBlob(secret) });
    const queryable = emptyQueryable();
    await wrappedStoreOf(queryable.store).commit({ roots: [keeper] });

    const client = clientOf(queryable);
    await expect(client.bundleFileOf(await readStoreObject(client, keeper.link, noteSchema))).rejects.toThrow(
      `${secret.link} is a Secret, which is not sent`,
    );
    expect((await client.readBlob(secret.link)).bytes).toEqual(secret.bytes);
  });
});

describe("Receive Bundle File", () => {
  it("keeps the root of the file with its closure, and records an Inbound of it at the time of the reading that names nothing it came by", async () => {
    const queryable = emptyQueryable();
    const file = encodeBundle(note.link, noteBlobs);

    const { result, commits } = await receiveBundleFile.perform(
      new Tasks(queryable, () => 7_000),
      encodeObject(receiveBundleFile.requestSchema, { file }),
    );
    expect(result.data.root.link).toBe(note.link);
    const inbound = new DataObject(
      await (await queryable.store.snapshot()).readObject(result.data.inbound.link),
      inboundSchema,
    );
    expect(inbound.data).toEqual({ bundle: Reference.fromBlob(note), at: 7_000 });
    expect(commits).toEqual([inbound.link]);
    expect(await recordedStatementsIn(queryable)).toEqual([inbound.link]);
    expect(
      sortedLinksOf(
        (await Closure.readFrom(await (await queryable.store.snapshot()).readObject(note.link))).blobs.values(),
      ),
    ).toEqual(sortedLinksOf(noteBlobs));
  });

  it("gives the root of a file that leaves out what the store holds as one that reads its closure, as its result then does", async () => {
    const queryable = await queryableOfNote();
    const laterNote = encodeObject(noteSchema, {
      text: "with the image of the store",
      image: Reference.fromBlob(image),
    });

    const { result } = await receiveBundleFile.perform(
      new Tasks(queryable, () => 7_000),
      encodeObject(receiveBundleFile.requestSchema, { file: encodeBundle(laterNote.link, [laterNote]) }),
    );
    const root = await readObject(result.data.root);
    expect(root.link).toBe(laterNote.link);
    expect((await root.readLinkedBlob(image.link)).bytes).toEqual(image.bytes);
    expect(sortedLinksOf((await Closure.readFrom(result)).blobs.values())).toEqual(
      expect.arrayContaining(sortedLinksOf([laterNote, noteSchema, schemaRoot, image])),
    );
  });

  it("gives a root that reads its closure, where the store comes to hold what the file leaves out once the action has begun", async () => {
    const queryable = emptyQueryable();
    const tasks = new Tasks(queryable, () => 7_000);
    const tasksAfterTheNoteIsKept: Tasks = {
      reading: () => tasks.reading(),
      run: (task) =>
        wrappedStoreOf(queryable.store)
          .commit({ roots: [note] })
          .then(() => tasks.run(task)),
    };
    const laterNote = encodeObject(noteSchema, {
      text: "with the image of the store",
      image: Reference.fromBlob(image),
    });

    const { result } = await receiveBundleFile.perform(
      tasksAfterTheNoteIsKept,
      encodeObject(receiveBundleFile.requestSchema, { file: encodeBundle(laterNote.link, [laterNote]) }),
    );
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
    const performed = receiveBundleFile.perform(
      new Tasks(queryable, () => 7_000),
      encodeObject(receiveBundleFile.requestSchema, { file: image.bytes }),
    );
    await expect(performed).rejects.toThrow("the bytes are not a CBOR sequence");
    expect(await revisionOf(queryable)).toBe(0);
  });

  it("fails for a file that leaves out a blob that its root links to and the store does not hold, and writes nothing", async () => {
    const queryable = emptyQueryable();
    const file = encodeBundle(note.link, [note, noteSchema, schemaRoot]);
    const performed = receiveBundleFile.perform(
      new Tasks(queryable, () => 7_000),
      encodeObject(receiveBundleFile.requestSchema, { file }),
    );
    await expect(performed).rejects.toThrow(
      `${note.link} links to ${image.link}, which it does not read and the store does not hold`,
    );
    expect(await revisionOf(queryable)).toBe(0);
  });
});
