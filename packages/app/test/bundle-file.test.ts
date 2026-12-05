import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { blobsOf, encodeObject, LinkValue, linkOf, readObject, rootSchema } from "@estoc/object";
import { secretSchema } from "@estoc/schema";
import { inboundSchema, perform, recordedStatements, type Store, Tasks } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { listedAction, receiveBundleFile } from "../src/index.ts";
import { appListing, clientOf, emptyStore, image, note, noteBlobs, noteSchema, storeOfNote } from "./fixtures.ts";

const sortedLinksOf = (blobs: Iterable<Uint8Array>) => Array.from(blobs, (bytes) => linkOf(bytes)).sort();

const blobCountOf = async (store: Store) => (await store.snapshot()).blobCount;

describe("a client of a runtime", () => {
  it("reads the bundle file of a root as that root with the blobs of its closure, and no other blob that the store holds", async () => {
    const store = await storeOfNote();
    const plainNote = encodeObject(noteSchema, { text: "with no image" });
    await store.commit({ roots: [plainNote.link], blobs: [plainNote.bytes] });

    const bundle = decodeBundle(await clientOf(store).bundleFileOf(plainNote.link));
    expect(bundle.link).toBe(plainNote.link);
    expect(sortedLinksOf(bundle.blobs())).toEqual(sortedLinksOf(blobsOf(plainNote)));
  });

  it("is refused the bundle file of a root that the store does not hold", async () => {
    const client = clientOf(emptyStore());
    await expect(client.bundleFileOf(note.link)).rejects.toThrow(`the store does not hold ${note.link}`);
  });

  it("is refused the bundle file of a blob that is not an object", async () => {
    const client = clientOf(await storeOfNote());
    await expect(client.bundleFileOf(linkOf(image))).rejects.toThrow("the root of a bundle is an object");
  });

  it("is refused the bundle file of a root whose closure holds a Secret, which it reads as a blob", async () => {
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32).fill(1) });
    const keeper = encodeObject(noteSchema, { text: "links to a secret", image: new LinkValue(secret.link) });
    const store = emptyStore();
    await store.commit({ roots: [keeper.link], blobs: [...blobsOf(keeper), ...blobsOf(secret)] });

    const client = clientOf(store);
    await expect(client.bundleFileOf(keeper.link)).rejects.toThrow(`${secret.link} is a Secret, which is not sent`);
    expect(await client.get(secret.link)).toEqual(secret.bytes);
  });
});

describe("Receive Bundle File", () => {
  it("keeps the root of the file with its closure, and records an Inbound of it at the time of the reading that names nothing it came by", async () => {
    const store = emptyStore();
    const file = encodeBundle(note.link, noteBlobs);

    const { result, commits } = await perform(new Tasks(store, () => 7_000), receiveBundleFile, { file });
    expect(result.data.root.link).toBe(note.link);
    const inbound = await readObject(store, result.data.inbound.link, inboundSchema);
    expect(inbound.data).toEqual({ bundle: new LinkValue(note.link), at: 7_000 });
    expect(commits).toEqual([note.link, inbound.link]);
    expect(await recordedStatements.boundTo(await store.snapshot()).members()).toEqual([inbound.link]);
    expect(sortedLinksOf((await store.closure(note.link)).values())).toEqual(sortedLinksOf(noteBlobs));
  });

  it("takes the file that a client read of another runtime, and its own client then reads the closure of the root", async () => {
    const giver = clientOf(await storeOfNote());
    const taker = clientOf(emptyStore(), appListing([], [listedAction(receiveBundleFile)]));

    const { result } = await taker.perform(receiveBundleFile, { file: await giver.bundleFileOf(note.link) });
    expect(result.data.root.link).toBe(note.link);
    expect(await taker.get(note.link)).toEqual(note.bytes);
    expect(await taker.get(linkOf(image))).toEqual(image);
  });

  it("fails for a file that is not a bundle, and writes nothing", async () => {
    const store = emptyStore();
    const performed = perform(new Tasks(store, () => 7_000), receiveBundleFile, { file: image });
    await expect(performed).rejects.toThrow("the root of a bundle is an object");
    expect(await blobCountOf(store)).toBe(0);
  });

  it("fails for a file that leaves out a blob that its root links to and the store does not hold, and writes nothing", async () => {
    const store = emptyStore();
    const file = encodeBundle(note.link, [note.bytes, noteSchema.bytes, rootSchema.bytes]);
    const performed = perform(new Tasks(store, () => 7_000), receiveBundleFile, { file });
    await expect(performed).rejects.toThrow(
      `${note.link} links to ${linkOf(image)}, which neither the batch nor the store holds`,
    );
    expect(await blobCountOf(store)).toBe(0);
  });
});
