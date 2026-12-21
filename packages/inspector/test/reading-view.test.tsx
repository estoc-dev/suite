import { encodeMarkdownBody } from "@estoc/blog";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import { AbsentBlob, type Blob } from "@estoc/object";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import { bodyRenderer } from "../src/body-renderer.tsx";
import { InspectorPageContext } from "../src/inspector-page.ts";
import { ReadingListener, ReadingView } from "../src/reading-view.tsx";
import type { Embedding, Reading, Renderer } from "../src/renderer.ts";
import { readRendering } from "../src/rendering.ts";
import { signatureRenderer } from "../src/signature-renderer.tsx";
import { inspectorPage } from "./fixtures.ts";

const { publish, signatures } = loadIdentity([ed25519]);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const signedIdentity = await publish(root, { at: 0 });
const body = encodeMarkdownBody("a *word*");
const signature = await signatures.sign(body, root, signedIdentity);

async function readReading(blob: Blob): Promise<Reading> {
  const { reading } = await readRendering(blob);
  assert.exists(reading);
  return reading;
}

const signatureReadingWith = (rendering: Embedding["rendering"]): Reading => ({
  kind: "read",
  renderer: signatureRenderer,
  value: { signature, object: { link: body.link, rendering } },
});

const unreadObject: Embedding["rendering"] = {
  status: "fulfilled",
  value: { inspection: body, reading: undefined },
};

function renderReading(
  reading: Reading,
  listenToReading: (isRead: Promise<void>) => () => void = () => () => {},
): { view: HTMLElement; reactRoot: Root } {
  const view = document.createElement("div");
  document.body.append(view);
  const reactRoot = createRoot(view);
  flushSync(() =>
    reactRoot.render(
      <InspectorPageContext value={inspectorPage}>
        <ReadingListener value={listenToReading}>
          <ReadingView reading={reading} />
        </ReadingListener>
      </InspectorPageContext>,
    ),
  );
  onTestFinished(() => {
    reactRoot.unmount();
    view.remove();
  });
  return { view, reactRoot };
}

const viewOf = (reading: Reading) => renderReading(reading).view;

const framedReadingUntil = (isRead: Promise<void>): Reading => {
  const renderer: Renderer<unknown> = {
    name: "a framed value",
    schema: bodyRenderer.schema,
    read: async () => undefined,
    viewOf: () => ({ view: <div className="shown" />, isRead }),
  };
  return { kind: "read", renderer, value: undefined };
};

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

describe("the view of a reading", () => {
  it("says what the page reads the object as, above what it reads", () => {
    const view = viewOf(signatureReadingWith(unreadObject));
    expect(textsOf(view, ":scope > .reading > .band")).toEqual(["Read by this page as a signature"]);
    expect(textsOf(view, "dt")).toEqual(["Identifier", "Key", "Object"]);
  });

  it("puts a body in a frame, and not its markup in the page, and says it is being read till the frame answers", async () => {
    const view = viewOf(await readReading(body));
    expect(textsOf(view, ".band")).toEqual(["Being read by this page as the body of a post"]);
    expect(view.querySelectorAll("iframe")).toHaveLength(1);
    expect(view.querySelector("em")).toBeNull();
  });

  it("says the page has read what it left to a frame once the frame has, above what the frame shows", async () => {
    const { promise: isRead, resolve } = Promise.withResolvers<void>();
    const view = viewOf(framedReadingUntil(isRead));
    expect(textsOf(view, ".band")).toEqual(["Being read by this page as a framed value"]);
    resolve();
    await vi.waitFor(() => expect(textsOf(view, ".band")).toEqual(["Read by this page as a framed value"]));
    expect(view.querySelector(".shown")).not.toBeNull();
  });

  it("says why, in place of what the frame shows, where a frame could not read what the page left to it", async () => {
    const { promise: isRead, reject } = Promise.withResolvers<void>();
    const view = viewOf(framedReadingUntil(isRead));
    const error = new Error("the data does not fit its schema");
    reject(error);
    await vi.waitFor(() =>
      expect(textsOf(view, "p")).toEqual(["Not read by this page as a framed value", error.message]),
    );
    expect(view.querySelector(".shown")).toBeNull();
  });

  it("tells what holds it of a reading that it leaves to a frame from its commit till it is taken out, and of none that it reads itself", () => {
    const isRead = new Promise<void>(() => {});
    const readings = new Set<Promise<void>>();
    const listenToReading = (reading: Promise<void>) => {
      readings.add(reading);
      return () => {
        readings.delete(reading);
      };
    };
    const { reactRoot } = renderReading(framedReadingUntil(isRead), listenToReading);
    renderReading(signatureReadingWith(unreadObject), listenToReading);
    expect(readings.size).toBe(1);
    expect(readings.has(isRead)).toBe(true);
    reactRoot.unmount();
    expect(readings.size).toBe(0);
  });

  it("fails the reading that it left to the frame of a body as it is taken out", async () => {
    let isRead: Promise<void> | undefined;
    const { view, reactRoot } = renderReading(await readReading(body), (reading) => {
      isRead = reading;
      return () => {};
    });
    assert.exists(isRead);
    expect(view.querySelectorAll("iframe")).toHaveLength(1);
    reactRoot.unmount();
    expect(view.querySelectorAll("iframe")).toHaveLength(0);
    await expect(isRead).rejects.toThrow();
  });

  it("says why the page could not read the object", () => {
    const error = new Error(`the signature does not verify for ${body.link}`);
    const view = viewOf({ kind: "unread", renderer: signatureRenderer, error });
    expect(textsOf(view, "p")).toEqual(["Not read by this page as a signature", error.message]);
    expect(view.querySelector(".problem")).not.toBeNull();
  });
});

describe("the view of what a reading embeds", () => {
  it("is the reading of it, in that of the object that embeds it", async () => {
    const view = viewOf(await readReading(signature.object));
    expect(textsOf(view, ":scope > .reading > .band")).toEqual(["Read by this page as a signature"]);
    expect(textsOf(view, ".reading > .reading > .band")).toEqual(["Being read by this page as the body of a post"]);
    expect(view.querySelectorAll(".reading > .reading iframe")).toHaveLength(1);
  });

  it("leads to it where no renderer takes it", () => {
    const view = viewOf(signatureReadingWith(unreadObject));
    expect(textsOf(view, ".reading > .reading p")).toEqual(["Not read by this page", body.link]);
    expect(view.querySelector(".reading > .reading a")?.getAttribute("href")).toBe(`#${body.link}`);
  });

  it("leads to it and says why where it could not be read, and leaves the reading of the object that embeds it", () => {
    const reason = new AbsentBlob(body.link);
    const view = viewOf(signatureReadingWith({ status: "rejected", reason }));
    expect(textsOf(view, ":scope > .reading > .band")).toEqual(["Read by this page as a signature"]);
    expect(textsOf(view, ".reading > .reading p")).toEqual(["Not read by this page", body.link, reason.message]);
  });

  it("tells what holds the view of a reading that it leaves to a frame", () => {
    const isRead = new Promise<void>(() => {});
    const readings: Promise<void>[] = [];
    const value = { inspection: body, reading: framedReadingUntil(isRead) };
    renderReading(signatureReadingWith({ status: "fulfilled", value }), (reading) => {
      readings.push(reading);
      return () => {};
    });
    expect(readings).toHaveLength(1);
    expect(readings[0]).toBe(isRead);
  });
});
