// @vitest-environment happy-dom
import { encodeMarkdownBody, markdownBodySchema, postSchema } from "@estoc/blog";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import { AbsentBlob, Blob, encodeObject, type Link, LinkValue } from "@estoc/object";
import { assert, describe, expect, it } from "vitest";
import { fragmentOf } from "../src/address.ts";
import { bodyRenderer } from "../src/body-renderer.ts";
import { h } from "../src/dom.ts";
import { DrawnFrames } from "../src/drawn-frames.ts";
import { bundleLinkView } from "../src/link-view.ts";
import { embeddedView, readingView } from "../src/reading-view.ts";
import type { PageReading, PageRenderer } from "../src/renderer.ts";
import { renderers } from "../src/renderers.ts";
import { signatureRenderer } from "../src/signature-renderer.ts";

const { publish, signatures } = loadIdentity([ed25519]);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const signedIdentity = await publish(root, { at: 0 });
const body = encodeMarkdownBody("a *word*");
const post = encodeObject(postSchema, {
  title: "Identity",
  description: "Who signs.",
  publishedOn: "2026-10-20",
  body: new LinkValue(body.link),
});
const signature = await signatures.sign(post, root, signedIdentity);

const views = { linkView: bundleLinkView(undefined, () => {}), frames: new DrawnFrames("") };

const viewOf = (reading: PageReading) => readingView(reading, views);

const readerOf = (blobs: readonly Blob[]) => new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));

async function readingAt(link: Link<unknown>, blobs: readonly Blob[]): Promise<PageReading> {
  const { reading } = await renderers.read(link, readerOf(blobs));
  assert.exists(reading);
  return reading;
}

const framedRenderer = (isRead: Promise<void>): PageRenderer<undefined, typeof markdownBodySchema> => ({
  name: "a framed value",
  schema: markdownBodySchema,
  read: async () => undefined,
  viewOf: () => ({ view: h("div", { class: "shown" }), isRead }),
});

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

describe("the view of a reading", () => {
  it("says what the page reads the object as, above what it reads", async () => {
    const view = viewOf(await readingAt(signature.link, [...signature.blobs]));
    expect(textsOf(view, ".band")[0]).toBe("Read by this page as a signature");
    expect(textsOf(view, "dt")).toEqual(["Identifier", "Key", "Object"]);
  });

  it("puts a body in a frame, and not its markup in the page, and says it is being read till the frame answers", () => {
    const view = viewOf({ kind: "read", renderer: bodyRenderer, value: { link: body.link, blobs: [body] } });
    expect(textsOf(view, ".band")).toEqual(["Being read by this page as the body of a post"]);
    expect(view.querySelectorAll("iframe")).toHaveLength(1);
    expect(view.querySelector("em")).toBeNull();
  });

  it("says the page has read what it left to a frame once the frame has, above what the frame shows", async () => {
    const { promise: isRead, resolve } = Promise.withResolvers<void>();
    const view = viewOf({ kind: "read", renderer: framedRenderer(isRead), value: undefined });
    expect(textsOf(view, ".band")).toEqual(["Being read by this page as a framed value"]);
    resolve();
    await isRead;
    expect(textsOf(view, ".band")).toEqual(["Read by this page as a framed value"]);
    expect(view.querySelector(".shown")).not.toBeNull();
  });

  it("says why, in place of what the frame shows, where a frame could not read what the page left to it", async () => {
    const { promise: isRead, reject } = Promise.withResolvers<void>();
    const view = viewOf({ kind: "read", renderer: framedRenderer(isRead), value: undefined });
    const error = new Error("the data does not fit its schema");
    reject(error);
    await expect(isRead).rejects.toThrow();
    expect(textsOf(view, "p")).toEqual(["Not read by this page as a framed value", error.message]);
    expect(view.querySelector(".shown")).toBeNull();
  });

  it("says why the page could not read the object", () => {
    const error = new Error(`the signature does not verify for ${post.link}`);
    const view = viewOf({ kind: "unread", renderer: signatureRenderer, error });
    expect(textsOf(view, "p")).toEqual(["Not read by this page as a signature", error.message]);
    expect(view.querySelector(".problem")).not.toBeNull();
  });

  it("names, as a link to follow, the link that a reading had no blob for", () => {
    const view = viewOf({ kind: "unread", renderer: signatureRenderer, error: new AbsentBlob(signedIdentity.link) });
    expect(textsOf(view, "p")).toEqual([
      "Not read by this page as a signature",
      `No blob is given for ${signedIdentity.link}.`,
    ]);
    expect(view.querySelector("a")?.getAttribute("href")).toBe(fragmentOf({ link: signedIdentity.link }));
    expect(view.querySelector(".problem")).toBeNull();
  });
});

describe("the view of a post", () => {
  it("shows its title, the day it is published on and its description, above its body in a frame", async () => {
    const view = viewOf(await readingAt(post.link, [post, body]));
    expect(textsOf(view, ".post p")).toEqual(["Identity", "2026-10-20", "Who signs."]);
    expect(view.querySelector("time")?.getAttribute("datetime")).toBe("2026-10-20");
    expect(textsOf(view, ".band")).toEqual([
      "Read by this page as a post",
      "Being read by this page as the body of a post",
    ]);
    expect(view.querySelectorAll("iframe")).toHaveLength(1);
  });

  it("shows its title and day where the file gives no blob for its body, and names the link of the body", async () => {
    const view = viewOf(await readingAt(post.link, [post]));
    expect(textsOf(view, ".post p")).toEqual(["Identity", "2026-10-20", "Who signs."]);
    expect(textsOf(view, ".reading .reading p")).toEqual([
      "Not read by this page",
      `No blob is given for ${body.link}.`,
    ]);
    expect(view.querySelectorAll("iframe")).toHaveLength(0);
  });
});

describe("the view of a signed post", () => {
  it("is the signature, then the post, then its body, each read by the page", async () => {
    const view = viewOf(await readingAt(signature.link, [...signature.blobs, post, body]));
    expect(textsOf(view, ".band")).toEqual([
      "Read by this page as a signature",
      "Read by this page as a post",
      "Being read by this page as the body of a post",
    ]);
  });
});

describe("the view of what a link leads to", () => {
  it("is the view of its reading, where the page reads it", async () => {
    const view = embeddedView(await renderers.read(body.link, readerOf([body])), views);
    expect(textsOf(view, ".band")).toEqual(["Being read by this page as the body of a post"]);
  });

  it("says the page does not read it, and names its link to follow, where no renderer takes it", async () => {
    const photo = new Blob(Uint8Array.of(0, 10, 255));
    const view = embeddedView(await renderers.read(photo.link, readerOf([photo])), views);
    expect(textsOf(view, "p")).toEqual(["Not read by this page", photo.link]);
    expect(view.querySelector("a")?.getAttribute("href")).toBe(fragmentOf({ link: photo.link }));
  });

  it("says no blob is given for it, where the file gives none", async () => {
    const view = embeddedView(await renderers.read(body.link, readerOf([])), views);
    expect(textsOf(view, "p")).toEqual(["Not read by this page", `No blob is given for ${body.link}.`]);
  });
});
