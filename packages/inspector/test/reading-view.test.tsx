import { encodeMarkdownBody, markdownBodySchema, type PostData, postSchema } from "@estoc/blog";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import {
  AbsentBlob,
  Blob,
  Closure,
  DecodedObject,
  ExtendedScope,
  encodeObject,
  ObjectValue,
  objectFormat,
  Reference,
  type Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import { bodyRenderer } from "../src/body-renderer.tsx";
import { InspectorPageContext } from "../src/inspector-page.ts";
import { ReadingListener, ReadingView } from "../src/reading-view.tsx";
import type { Reading, Renderer } from "../src/renderer.ts";
import { readRendering } from "../src/rendering.ts";
import { signatureRenderer } from "../src/signature-renderer.tsx";
import { inspectorPage, objectWithBlobs } from "./fixtures.ts";

const noBlobs: Scope = { get: async () => undefined };

const { identities, signatures, signedIdentities } = loadIdentity([ed25519]);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const signedIdentity = await signedIdentities.sign(identities.encode(root.publicKey, { at: 0 }), root);
const body = encodeMarkdownBody("a *word*");
const signature = await signatures.sign(body, root, signedIdentity);
const note = encodeObject(schema("Note", { text: string() }), { text: "a note" });
const noteSignature = await signatures.sign(note, root, signedIdentity);

async function readReading(blob: Blob): Promise<Reading> {
  const { reading } = await readRendering(blob);
  assert.exists(reading);
  return reading;
}

async function readSignatureWithoutBody(): Promise<Reading> {
  const { blobs } = await Closure.readFrom(signature.object);
  const blobsWithoutBody = Array.from(blobs.values()).filter(({ link }) => link !== body.link);
  return readReading(new TaggedObject(signature.object, new ExtendedScope(noBlobs, blobsWithoutBody)));
}

function renderReading(
  reading: Reading,
  listenToReading: (isRead: Promise<void>) => () => void = () => () => {},
): { view: HTMLElement; reactRoot: Root; show(reading: Reading): void } {
  const view = document.createElement("div");
  document.body.append(view);
  const reactRoot = createRoot(view);
  const show = (shownReading: Reading) =>
    flushSync(() =>
      reactRoot.render(
        <InspectorPageContext value={inspectorPage}>
          <ReadingListener value={listenToReading}>
            <ReadingView reading={shownReading} />
          </ReadingListener>
        </InspectorPageContext>,
      ),
    );
  show(reading);
  onTestFinished(() => {
    reactRoot.unmount();
    view.remove();
  });
  return { view, reactRoot, show };
}

const viewOf = (reading: Reading) => renderReading(reading).view;

const framedReadingUntil = (isRead: Promise<void>): Reading => {
  const renderer: Renderer<unknown> = {
    name: "a framed value",
    schema: bodyRenderer.schema,
    read: async () => undefined,
    viewOf: () => ({ view: <div className="shown" />, isRead }),
  };
  return { kind: "read", id: 0, renderer, value: undefined };
};

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

describe("the view of a reading", () => {
  it("says what the page reads the object as, above what it reads", async () => {
    const view = viewOf(await readReading(noteSignature.object));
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

  it("tells what holds it of a reading that it leaves to a frame from its commit till it is taken out, and of none that it reads itself", async () => {
    const isRead = new Promise<void>(() => {});
    const readings = new Set<Promise<void>>();
    const listenToReading = (reading: Promise<void>) => {
      readings.add(reading);
      return () => {
        readings.delete(reading);
      };
    };
    const { reactRoot } = renderReading(framedReadingUntil(isRead), listenToReading);
    renderReading(await readReading(noteSignature.object), listenToReading);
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

describe("the view of a post", () => {
  const readPost = (data: Partial<PostData>) =>
    readReading(
      encodeObject(postSchema, {
        title: "Identity",
        publishedOn: "2026-10-20",
        body: Reference.fromBlob(body),
        ...data,
      }),
    );

  it("shows its title, its day and its description above its body", async () => {
    const view = viewOf(await readPost({ description: "What a name is." }));
    expect(textsOf(view, ".band, .post p")).toEqual([
      "Read by this page as a post",
      "Identity",
      "2026-10-20",
      "What a name is.",
      "Being read by this page as the body of a post",
    ]);
    expect(view.querySelectorAll(".reading > .reading iframe")).toHaveLength(1);
  });

  it("shows its title and its day still, and leads to its body, where no renderer takes that", async () => {
    const view = viewOf(await readPost({ body: Reference.fromBlob(note) }));
    expect(textsOf(view, "p")).toEqual([
      "Read by this page as a post",
      "Identity",
      "2026-10-20",
      "Not read by this page",
      note.link,
    ]);
  });

  it("shows its title and its day still, and says why its body is not read, where a renderer takes that and its data does not fit", async () => {
    const misfit = new Blob(objectFormat.encode(new ObjectValue(markdownBodySchema.link, { text: 7 })));
    const misfitBody = objectWithBlobs(new DecodedObject(misfit), markdownBodySchema, schemaRoot);
    const view = viewOf(await readPost({ body: Reference.fromBlob(misfitBody) }));
    expect(textsOf(view, "p")).toEqual([
      "Read by this page as a post",
      "Identity",
      "2026-10-20",
      "Not read by this page as the body of a post",
      'the data does not fit its schema: ["text"]: not a string',
    ]);
  });
});

describe("the view of what a reading embeds", () => {
  it("is the reading of it, in that of the object that embeds it", async () => {
    const view = viewOf(await readReading(signature.object));
    expect(textsOf(view, ":scope > .reading > .band")).toEqual(["Read by this page as a signature"]);
    expect(textsOf(view, ".reading > .reading > .band")).toEqual(["Being read by this page as the body of a post"]);
    expect(view.querySelectorAll(".reading > .reading iframe")).toHaveLength(1);
  });

  it("leads to it where no renderer takes it", async () => {
    const view = viewOf(await readReading(noteSignature.object));
    expect(textsOf(view, ".reading > .reading p")).toEqual(["Not read by this page", note.link]);
    expect(view.querySelector(".reading > .reading a")?.getAttribute("href")).toBe(`#${note.link}`);
  });

  it("leads to it and says why where it could not be read, and leaves the reading of the object that embeds it", async () => {
    const view = viewOf(await readSignatureWithoutBody());
    expect(textsOf(view, ":scope > .reading > .band")).toEqual(["Read by this page as a signature"]);
    expect(textsOf(view, ".reading > .reading p")).toEqual([
      "Not read by this page",
      body.link,
      new AbsentBlob(body.link).message,
    ]);
  });

  it("tells what holds the view of a reading that it leaves to a frame", async () => {
    const readings: Promise<void>[] = [];
    renderReading(await readReading(signature.object), (reading) => {
      readings.push(reading);
      return () => {};
    });
    expect(readings).toHaveLength(1);
  });

  it("is of the last reading shown, where the object that embeds it is read more than once", async () => {
    const readings = new Set<Promise<void>>();
    const { view, show } = renderReading(await readSignatureWithoutBody(), (reading) => {
      readings.add(reading);
      return () => {
        readings.delete(reading);
      };
    });
    const countsOf = () => ({
      problems: view.querySelectorAll(".problem").length,
      frames: view.querySelectorAll("iframe").length,
      readings: readings.size,
    });
    expect(countsOf()).toEqual({ problems: 1, frames: 0, readings: 0 });
    show(await readReading(signature.object));
    expect(countsOf()).toEqual({ problems: 0, frames: 1, readings: 1 });
    show(await readSignatureWithoutBody());
    expect(countsOf()).toEqual({ problems: 1, frames: 0, readings: 0 });
  });

  it("keeps its frame where the same reading is shown again", async () => {
    const reading = await readReading(signature.object);
    const { view, show } = renderReading(reading);
    const frame = view.querySelector("iframe");
    assert.exists(frame);
    show(reading);
    expect(view.querySelector("iframe")).toBe(frame);
  });
});
