import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { type Bytes, blobsOf, encodeObject, LinkValue, readObject, schemaRoot } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { secretSchema } from "@estoc/schema";
import { inboundSchema, perform, Tasks } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { recordedStatementsIn } from "../../query/test/links-read.ts";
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
} from "./fixtures.ts";

const sortedLinksOf = (blobs: Iterable<Bytes<unknown>>) => Array.from(blobs, (blob) => blob.link).sort();

const blobCountOf = async (queryable: Queryable) => (await queryable.store.snapshot()).blobCount;

describe("a client of a runtime", () => {
  it("reads the bundle file of a root as that root with the blobs of its closure, and no other blob that the store holds", async () => {
    const queryable = await queryableOfNote();
    const plainNote = encodeObject(noteSchema, { text: "with no image" });
    await queryable.store.commit({ roots: [plainNote.link], blobs: [plainNote] });

    const bundle = decodeBundle(await clientOf(queryable).bundleFileOf(plainNote.link));
    expect(bundle.link).toBe(plainNote.link);
    expect(sortedLinksOf(bundle.blobs())).toEqual(sortedLinksOf(blobsOf(plainNote)));
  });

  it("is refused the bundle file of a root that the store does not hold", async () => {
    const client = clientOf(emptyQueryable());
    await expect(client.bundleFileOf(note.link)).rejects.toThrow(`the store does not hold ${note.link}`);
  });

  it("is refused the bundle file of a blob that is not an object", async () => {
    const client = clientOf(await queryableOfNote());
    await expect(client.bundleFileOf(image.link)).rejects.toThrow("the root of a bundle is an object");
  });

  it("is refused the bundle file of a root whose closure holds a Secret, which it reads as a blob", async () => {
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32).fill(1) });
    const keeper = encodeObject(noteSchema, { text: "links to a secret", image: new LinkValue(secret.link) });
    const queryable = emptyQueryable();
    await queryable.store.commit({ roots: [keeper.link], blobs: [...blobsOf(keeper), ...blobsOf(secret)] });

    const client = clientOf(queryable);
    await expect(client.bundleFileOf(keeper.link)).rejects.toThrow(`${secret.link} is a Secret, which is not sent`);
    expect(await client.get(secret.link)).toMatchObject({ bytes: secret.bytes });
  });
});

describe("Receive Bundle File", () => {
  it("keeps the root of the file with its closure, and records an Inbound of it at the time of the reading that names nothing it came by", async () => {
    const queryable = emptyQueryable();
    const file = encodeBundle(note.link, noteBlobs);

    const { result, commits } = await perform(new Tasks(queryable, () => 7_000), receiveBundleFile, { file });
    expect(result.data.root.link).toBe(note.link);
    const inbound = await readObject(queryable.store, result.data.inbound.link, inboundSchema);
    expect(inbound.data).toEqual({ bundle: new LinkValue(note.link), at: 7_000 });
    expect(commits).toEqual([note.link, inbound.link]);
    expect(await recordedStatementsIn(queryable)).toEqual([inbound.link]);
    expect(sortedLinksOf((await queryable.store.closure(note.link)).values())).toEqual(sortedLinksOf(noteBlobs));
  });

  it("takes the file that a client read of another runtime, and its own client then reads the closure of the root", async () => {
    const giver = clientOf(await queryableOfNote());
    const taker = clientOf(emptyQueryable(), appListing([], [listedAction(receiveBundleFile)]));

    const { result } = await taker.perform(receiveBundleFile, { file: await giver.bundleFileOf(note.link) });
    expect(result.data.root.link).toBe(note.link);
    expect(await taker.get(note.link)).toMatchObject({ bytes: note.bytes });
    expect(await taker.get(image.link)).toEqual(image);
  });

  it("fails for a file that is not a bundle, and writes nothing", async () => {
    const queryable = emptyQueryable();
    const performed = perform(new Tasks(queryable, () => 7_000), receiveBundleFile, { file: image.bytes });
    await expect(performed).rejects.toThrow("the root of a bundle is an object");
    expect(await blobCountOf(queryable)).toBe(0);
  });

  it("fails for a file that leaves out a blob that its root links to and the store does not hold, and writes nothing", async () => {
    const queryable = emptyQueryable();
    const file = encodeBundle(note.link, [note, noteSchema, schemaRoot]);
    const performed = perform(new Tasks(queryable, () => 7_000), receiveBundleFile, { file });
    await expect(performed).rejects.toThrow(
      `${note.link} links to ${image.link}, which neither the batch nor the store holds`,
    );
    expect(await blobCountOf(queryable)).toBe(0);
  });
});
