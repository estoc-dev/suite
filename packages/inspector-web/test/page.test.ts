import { createServer } from "node:http";
import { encodeMarkdownBody, markdownBodySchema, postSchema } from "@estoc/blog";
import { encodeBundle } from "@estoc/bundle";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import {
  AbsentBlob,
  AbsentLinkedBlob,
  Blob,
  Closure,
  encodeObject,
  Reference,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { afterAll, assert, describe, expect, it } from "vitest";
import { readClosureBlobs } from "../../identity/test/fixtures.ts";
import { latestOnly } from "../src/latest.ts";
import { Loads } from "../src/loads.ts";
import { fetchFile, type Page, readFile, readPage } from "../src/page.ts";

const photoBytes = Uint8Array.of(0, 10, 255);
const photo = new Blob(photoBytes);
const albumSchema = schema("Album", { cover: link() });
const album = encodeObject(albumSchema, { cover: Reference.fromBlob(photo) });
const albumFile = new File([encodeBundle(album.link, [album, photo, albumSchema, schemaRoot])], "album.eof");

const body = encodeMarkdownBody("## Identity\n");
const post = encodeObject(postSchema, { title: "Identity", publishedOn: "2026-10-20", body: Reference.fromBlob(body) });
const postFile = new File(
  [encodeBundle(post.link, [post, body, postSchema, schemaRoot, markdownBodySchema, schemaRoot])],
  "post.eof",
);

const { identities, signatures, signedIdentities } = loadIdentity([ed25519]);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const signedIdentity = await signedIdentities.sign(identities.encode(root.publicKey, { at: 0 }), root);
const signature = await signatures.sign(body, root, signedIdentity);
const signatureFile = new File(
  [encodeBundle(signature.link, await readClosureBlobs(signature.object))],
  "signature.eof",
);

const loads = new Loads();
const removal = new Error("the file was removed");

function lostFile(name: string): { readonly file: Pick<File, "name" | "arrayBuffer">; readonly fail: () => void } {
  let fail = () => {};
  const bytes = new Promise<ArrayBuffer>((_, reject) => {
    fail = () => reject(removal);
  });
  return { file: { name, arrayBuffer: () => bytes }, fail: () => fail() };
}

describe("reading a file", () => {
  it("gives the closure of the root of a complete bundle", async () => {
    const file = await readFile(albumFile);
    expect(file).toMatchObject({ kind: "open", name: "album.eof" });
    if (file.kind !== "open") throw new Error(file.kind);
    expect(file.closure.root.link).toBe(album.link);
    expect(file.blobs.map(({ blob }) => blob.link)).toEqual([
      album.link,
      albumSchema.link,
      photo.link,
      schemaRoot.link,
    ]);
  });

  it("names the link of a missing blob in an incomplete bundle", async () => {
    const file = await readFile(new File([encodeBundle(album.link, [album, albumSchema, schemaRoot])], "album.eof"));
    expect(file).toEqual({
      kind: "incomplete",
      name: "album.eof",
      error: new AbsentLinkedBlob(album.link, photo.link),
    });
  });

  it("gives a refusal for bytes that are not a bundle", async () => {
    const file = await readFile(new File([photoBytes], "photo.jpg"));
    expect(file).toMatchObject({ kind: "refused", name: "photo.jpg" });
  });

  it("gives the failure of a file that gives no bytes, and does not throw it", async () => {
    const lost = lostFile("lost.eof");
    lost.fail();
    expect(await readFile(lost.file)).toEqual({ kind: "unread", name: "lost.eof", error: removal });
  });
});

describe("fetching a file", async () => {
  const albumBytes = new Uint8Array(await albumFile.arrayBuffer());
  const site = createServer(({ url }, response) => {
    if (url === "/album.eof") response.end(albumBytes);
    else if (url === "/photo.jpg") response.end(photoBytes);
    else if (url === "/cut.eof") response.destroy();
    else if (url === "/half.eof") {
      response.writeHead(200, { "content-length": albumBytes.length });
      response.write(albumBytes.subarray(0, 1), () => response.destroy());
    } else response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const address = site.address();
  if (address === null || typeof address === "string") throw new Error("the site has no port");
  const origin = `http://127.0.0.1:${address.port}`;
  afterAll(() => void site.close());

  it("gives the bundle at the URL, named by it", async () => {
    const file = await fetchFile(`${origin}/album.eof`);
    expect(file).toMatchObject({
      kind: "open",
      name: `${origin}/album.eof`,
      bytes: albumBytes,
      closure: { root: { link: album.link } },
    });
  });

  it("gives a refusal for bytes that are not a bundle", async () => {
    expect(await fetchFile(`${origin}/photo.jpg`)).toMatchObject({ kind: "refused", name: `${origin}/photo.jpg` });
  });

  it("gives the status of a site that has no file there", async () => {
    expect(await fetchFile(`${origin}/lost.eof`)).toEqual({
      kind: "unserved",
      name: `${origin}/lost.eof`,
      status: 404,
    });
  });

  it.each([
    ["a request that gets no answer", "/cut.eof"],
    ["an answer that ends before the whole file", "/half.eof"],
  ])("gives the failure of %s, and does not throw it", async (_, path) => {
    expect(await fetchFile(`${origin}${path}`)).toMatchObject({
      kind: "unfetched",
      name: `${origin}${path}`,
      error: expect.any(Error),
    });
  });
});

describe("the page of a file", () => {
  it("is closed where there is no load", async () => {
    expect(await readPage(undefined)).toEqual({ kind: "closed" });
  });

  it("is at the root where no link is named", async () => {
    const page = await readPage(loads.readFile(albumFile));
    expect(page).toMatchObject({
      kind: "open",
      link: album.link,
      rendering: { inspection: { link: album.link, schema: { link: albumSchema.link } } },
    });
  });

  it("is at the link that is named", async () => {
    const page = await readPage(loads.readFile(albumFile), photo.link);
    expect(page).toMatchObject({ kind: "open", link: photo.link, rendering: { inspection: photo } });
  });

  it("has the body the page reads an object as, with the blobs of the file reached from it, at the link of the object", async () => {
    const page = await readPage(loads.readFile(postFile), body.link);
    assert(page.kind === "open" && page.rendering?.reading?.kind === "read");
    expect(page.link).toBe(body.link);
    const framedBody = page.rendering.reading.value;
    assert.instanceOf(framedBody, TaggedObject);
    expect(framedBody.link).toBe(body.link);
    expect(new Set((await Closure.readFrom(framedBody)).blobs.keys())).toEqual(
      new Set([body, markdownBodySchema, schemaRoot].map(({ link }) => link)),
    );
  });

  it("has no rendering of a body the file carries outside the closure of its root, at the link of that body", async () => {
    const formerBody = encodeMarkdownBody("## A first edition\n");
    const file = new File(
      [encodeBundle(post.link, [post, body, formerBody, postSchema, schemaRoot, markdownBodySchema, schemaRoot])],
      "post.eof",
    );
    const page = await readPage(loads.readFile(file), formerBody.link);
    expect(page).toMatchObject({ kind: "open", link: formerBody.link, rendering: undefined });
  });

  it("has no more than the fields of an object of a schema the page does not read", async () => {
    const page = await readPage(loads.readFile(albumFile));
    expect(page).toMatchObject({ link: album.link, rendering: { reading: undefined } });
  });

  it("is the incompleteness of its file, though a file opened before holds what it leaves out", async () => {
    expect(await readPage(loads.readFile(signatureFile))).toMatchObject({
      rendering: { reading: { kind: "read", value: { signature: { link: signature.link } } } },
    });
    const alone = new File([encodeBundle(signature.link, [signature.object])], "signature-alone.eof");
    expect(await readPage(loads.readFile(alone))).toMatchObject({
      kind: "incomplete",
      name: "signature-alone.eof",
      error: expect.any(AbsentBlob),
    });
  });

  it("is the failure of a file that could not be read, at any link", async () => {
    const lost = lostFile("lost.eof");
    lost.fail();
    const load = loads.readFile(lost.file);
    expect(await readPage(load)).toEqual({ kind: "unread", name: "lost.eof", error: removal });
    expect(await readPage(load, album.link)).toEqual({
      kind: "unread",
      name: "lost.eof",
      error: removal,
    });
  });
});

describe("the pages shown as files are chosen", () => {
  it("have the failure of the file chosen last, in place of the file before it", async () => {
    const shownPages: Page[] = [];
    const show = latestOnly<Page>((page) => shownPages.push(page));
    await show(readPage(loads.readFile(albumFile)));
    const lost = lostFile("lost.eof");
    const lastPage = show(readPage(loads.readFile(lost.file)));
    lost.fail();
    await lastPage;
    expect(shownPages.map(({ kind }) => kind)).toEqual(["open", "unread"]);
  });

  it("do not have the failure of an earlier file that fails after a later one is shown", async () => {
    const shownPages: Page[] = [];
    const show = latestOnly<Page>((page) => shownPages.push(page));
    const lost = lostFile("lost.eof");
    const earlierPage = show(readPage(loads.readFile(lost.file)));
    await show(readPage(loads.readFile(albumFile)));
    lost.fail();
    await earlierPage;
    expect(shownPages.map(({ kind }) => kind)).toEqual(["open"]);
  });
});
