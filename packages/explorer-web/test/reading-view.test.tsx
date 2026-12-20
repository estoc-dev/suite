import { encodeMarkdownBody, markdownBodySchema, postSchema } from "@estoc/blog";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import { Blob, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import { bodyRenderer } from "../src/body-renderer.tsx";
import { EmbeddedView, ReadingListener, ReadingView } from "../src/reading-view.tsx";
import type { PageReading, PageRenderer, PageRendering } from "../src/renderer.ts";
import { renderers } from "../src/renderers.ts";
import { FrameScript } from "../src/sandbox-frame-view.tsx";
import { signatureRenderer } from "../src/signature-renderer.tsx";
import { readerOf } from "./fixtures.ts";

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

async function readingAt(link: Link<unknown>, ...blobs: readonly Blob[]): Promise<PageReading> {
  const { reading } = await renderers.read(link, readerOf(...blobs));
  assert.exists(reading);
  return reading;
}

function renderNode(
  node: ReactNode,
  listenToReading: (isRead: Promise<void>) => () => void = () => () => {},
): { view: HTMLElement; reactRoot: Root } {
  const view = document.createElement("div");
  document.body.append(view);
  const reactRoot = createRoot(view);
  flushSync(() =>
    reactRoot.render(
      <FrameScript value="">
        <ReadingListener value={listenToReading}>{node}</ReadingListener>
      </FrameScript>,
    ),
  );
  onTestFinished(() => {
    reactRoot.unmount();
    view.remove();
  });
  return { view, reactRoot };
}

const renderReading = (reading: PageReading, listenToReading?: (isRead: Promise<void>) => () => void) =>
  renderNode(<ReadingView reading={reading} />, listenToReading);

const viewOf = (reading: PageReading) => renderReading(reading).view;

const framedRenderer = (isRead: Promise<void>): PageRenderer<undefined, typeof markdownBodySchema> => ({
  name: "a framed value",
  schema: markdownBodySchema,
  read: async () => undefined,
  viewOf: () => ({ view: <div className="shown" />, isRead }),
});

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

describe("the view of a reading", () => {
  it("says what the page reads the object as, above what it reads", async () => {
    const view = viewOf(await readingAt(signature.link, ...signature.blobs));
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
    await vi.waitFor(() => expect(textsOf(view, ".band")).toEqual(["Read by this page as a framed value"]));
    expect(view.querySelector(".shown")).not.toBeNull();
  });

  it("says why, in place of what the frame shows, where a frame could not read what the page left to it", async () => {
    const { promise: isRead, reject } = Promise.withResolvers<void>();
    const view = viewOf({ kind: "read", renderer: framedRenderer(isRead), value: undefined });
    const error = new Error("the data does not fit its schema");
    reject(error);
    await vi.waitFor(() =>
      expect(textsOf(view, "p")).toEqual(["Not read by this page as a framed value", error.message]),
    );
    expect(view.querySelector(".shown")).toBeNull();
  });

  it("tells what holds it of a reading that it leaves to a frame from its commit till it is taken out, and of none that it reads itself", async () => {
    const signatureReading = await readingAt(signature.link, ...signature.blobs);
    const isRead = new Promise<void>(() => {});
    const readings = new Set<Promise<void>>();
    const listenToReading = (reading: Promise<void>) => {
      readings.add(reading);
      return () => {
        readings.delete(reading);
      };
    };
    const { reactRoot } = renderReading(
      { kind: "read", renderer: framedRenderer(isRead), value: undefined },
      listenToReading,
    );
    renderReading(signatureReading, listenToReading);
    expect(readings.size).toBe(1);
    expect(readings.has(isRead)).toBe(true);
    reactRoot.unmount();
    expect(readings.size).toBe(0);
  });

  it("fails the reading that it left to the frame of a body as it is taken out", async () => {
    let isRead: Promise<void> | undefined;
    const { reactRoot } = renderReading(
      { kind: "read", renderer: bodyRenderer, value: { link: body.link, blobs: [body] } },
      (reading) => {
        isRead = reading;
        return () => {};
      },
    );
    assert.exists(isRead);
    reactRoot.unmount();
    await expect(isRead).rejects.toThrow();
  });

  it("says why the page could not read the object", () => {
    const error = new Error(`the signature does not verify for ${body.link}`);
    const view = viewOf({ kind: "unread", renderer: signatureRenderer, error });
    expect(textsOf(view, "p")).toEqual(["Not read by this page as a signature", error.message]);
    expect(view.querySelector(".problem")).not.toBeNull();
  });
});

describe("the view of a post", () => {
  it("shows its title, the day it is published on and its description, above its body in a frame", async () => {
    const view = viewOf(await readingAt(post.link, post, body));
    expect(textsOf(view, ".post p")).toEqual(["Identity", "2026-10-20", "Who signs."]);
    expect(view.querySelector("time")?.getAttribute("datetime")).toBe("2026-10-20");
    expect(textsOf(view, ".band")).toEqual([
      "Read by this page as a post",
      "Being read by this page as the body of a post",
    ]);
    expect(view.querySelectorAll("iframe")).toHaveLength(1);
  });

  it("tells what holds it of the reading of the frame of its body", async () => {
    const readings = new Set<Promise<void>>();
    renderReading(await readingAt(post.link, post, body), (reading) => {
      readings.add(reading);
      return () => readings.delete(reading);
    });
    expect(readings.size).toBe(1);
  });
});

describe("the view of a signed post", () => {
  it("is the signature, then the post, then its body, each read by the page", async () => {
    const view = viewOf(await readingAt(signature.link, ...signature.blobs, post, body));
    expect(textsOf(view, ".band")).toEqual([
      "Read by this page as a signature",
      "Read by this page as a post",
      "Being read by this page as the body of a post",
    ]);
  });
});

describe("the view of what a link leads to", () => {
  const embeddedViewOf = (rendering: PageRendering) => renderNode(<EmbeddedView rendering={rendering} />).view;

  it("says the page does not read it, and names its link to follow, where no renderer takes it", async () => {
    const photo = new Blob(Uint8Array.of(0, 10, 255));
    const view = embeddedViewOf(await renderers.read(photo.link, readerOf(photo)));
    expect(textsOf(view, "p")).toEqual(["Not read by this page", photo.link]);
    expect(view.querySelector("a")?.getAttribute("href")).toBe(`#${photo.link}`);
  });

  it("says the runtime gives no blob for it, where it gives none", async () => {
    const view = embeddedViewOf(await renderers.read(body.link, readerOf()));
    expect(textsOf(view, "p")).toEqual(["Not read by this page", `The runtime gives no blob for ${body.link}.`]);
  });
});
