import { markdownBodyOf, markdownBodySchema, postSchema } from "@estoc/blog";
import { encodeBundle } from "@estoc/bundle";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import { encodeObject, LinkValue, linkOf, ObjectValue, objectFormat } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import { fragmentOf } from "../src/address.ts";
import { latestOnly } from "../src/latest.ts";
import { type Page, pageOf, readFile } from "../src/page.ts";

const photo = Uint8Array.of(0, 10, 255);
const albumSchema = schema("Album", { cover: link() });
const album = encodeObject(albumSchema, { cover: new LinkValue(linkOf(photo)) });
const albumFile = new File([encodeBundle(album.link, [album.bytes, photo])], "album.eof");

const body = markdownBodyOf("## Identity\n");
const post = encodeObject(postSchema, { title: "Identity", date: "2026-10-20", body: new LinkValue(body.link) });
const postFile = new File([encodeBundle(post.link, [post.bytes, body.bytes])], "post.eof");

const { publish, signatures } = loadIdentity([ed25519]);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const signedIdentity = await publish(root, { at: 0 });
const signature = await signatures
  .actor(root, signedIdentity.identity.identifier, async () => signedIdentity)
  .sign(body);
const signatureBytes = signature.blobs.find((blob) => linkOf(blob) === signature.link);
assert.exists(signatureBytes);
const signatureFile = new File([encodeBundle(signature.link, [...signature.blobs, body.bytes])], "signature.eof");

const removal = new Error("the file was removed");

/** A file that gives no bytes once `fail` is called, as one removed after it was chosen. */
function lostFile(name: string): { readonly file: Pick<File, "name" | "arrayBuffer">; readonly fail: () => void } {
  let fail = () => {};
  const bytes = new Promise<ArrayBuffer>((_, reject) => {
    fail = () => reject(removal);
  });
  return { file: { name, arrayBuffer: () => bytes }, fail: () => fail() };
}

describe("reading a file", () => {
  it("gives the bundle of a file that is one, with its blobs", async () => {
    const file = await readFile(albumFile);
    expect(file).toMatchObject({ kind: "open", name: "album.eof" });
    if (file.kind !== "open") throw new Error(file.kind);
    expect(file.bundle.link).toBe(album.link);
    expect(file.blobs.map(({ inspection }) => inspection.link)).toEqual([album.link, linkOf(photo)]);
  });

  it("gives a refusal for bytes that are not a bundle", async () => {
    const file = await readFile(new File([photo], "photo.jpg"));
    expect(file).toMatchObject({ kind: "refused", name: "photo.jpg" });
  });

  it("gives the failure of a file that gives no bytes, and does not throw it", async () => {
    const lost = lostFile("lost.eof");
    lost.fail();
    expect(await readFile(lost.file)).toEqual({ kind: "unread", name: "lost.eof", error: removal });
  });
});

describe("the page of a file", () => {
  it("is closed where no file was chosen", async () => {
    expect(await pageOf(undefined, "")).toEqual({ kind: "closed" });
  });

  it("is at the root for a fragment that names no link", async () => {
    const page = await pageOf(readFile(albumFile), "");
    expect(page).toMatchObject({ kind: "open", inspection: { kind: "object", link: album.link } });
  });

  it("is at the link that the fragment names", async () => {
    const page = await pageOf(readFile(albumFile), fragmentOf(linkOf(photo)));
    expect(page).toMatchObject({ kind: "open", inspection: { kind: "bytes", link: linkOf(photo) } });
  });

  it("has the body the page reads an object as, at the link of the object", async () => {
    const page = await pageOf(readFile(postFile), fragmentOf(body.link));
    expect(page).toMatchObject({
      inspection: { link: body.link },
      reading: { kind: "read", value: { link: body.link, html: "<h2>Identity</h2>\n" } },
    });
  });

  it("has why the page could not read a body, where the file leaves out the blob of its schema", async () => {
    const misfit = objectFormat.encode(new ObjectValue(markdownBodySchema.link, { text: 7 }));
    const page = await pageOf(readFile(new File([encodeBundle(linkOf(misfit), [misfit])], "misfit.eof")), "");
    expect(page).toMatchObject({ inspection: { schema: { kind: "absent" } }, reading: { kind: "unread" } });
  });

  it("has no more than the fields of an object of a schema the page does not read", async () => {
    const page = await pageOf(readFile(postFile), "");
    expect(page).toMatchObject({ inspection: { link: post.link }, reading: undefined });
  });

  it("has a signature it has read in its file again, without verifying it again", async () => {
    const fileTask = readFile(signatureFile);
    expect(await pageOf(fileTask, "")).toMatchObject({ reading: { kind: "read", value: { link: signature.link } } });
    await pageOf(fileTask, fragmentOf(body.link));
    const verify = vi.spyOn(ed25519, "verify");
    onTestFinished(() => verify.mockRestore());
    expect(await pageOf(fileTask, "")).toMatchObject({ reading: { kind: "read", value: { link: signature.link } } });
    expect(verify).not.toHaveBeenCalled();
  });

  it("is read from its file alone, though a file opened before gives what it lacks", async () => {
    await pageOf(readFile(signatureFile), "");
    const alone = new File([encodeBundle(signature.link, [signatureBytes])], "signature-alone.eof");
    expect(await pageOf(readFile(alone), "")).toMatchObject({
      reading: { kind: "unread", error: { link: signature.signedIdentity.link } },
    });
  });

  it("is the failure of a file that could not be read, at any fragment", async () => {
    const lost = lostFile("lost.eof");
    lost.fail();
    const fileTask = readFile(lost.file);
    expect(await pageOf(fileTask, "")).toEqual({ kind: "unread", name: "lost.eof", error: removal });
    expect(await pageOf(fileTask, fragmentOf(album.link))).toEqual({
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
    await show(pageOf(readFile(albumFile), ""));
    const lost = lostFile("lost.eof");
    const lastPage = show(pageOf(readFile(lost.file), ""));
    lost.fail();
    await lastPage;
    expect(shownPages.map(({ kind }) => kind)).toEqual(["open", "unread"]);
  });

  it("do not have the failure of an earlier file that fails after a later one is shown", async () => {
    const shownPages: Page[] = [];
    const show = latestOnly<Page>((page) => shownPages.push(page));
    const lost = lostFile("lost.eof");
    const earlierPage = show(pageOf(readFile(lost.file), ""));
    await show(pageOf(readFile(albumFile), ""));
    lost.fail();
    await earlierPage;
    expect(shownPages.map(({ kind }) => kind)).toEqual(["open"]);
  });
});
