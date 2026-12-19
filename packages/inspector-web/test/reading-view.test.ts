// @vitest-environment happy-dom
import { encodeMarkdownBody } from "@estoc/blog";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import { AbsentBlob } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { fragmentOf } from "../src/address.ts";
import { bodyReading } from "../src/body-reading.ts";
import { DrawnFrames } from "../src/drawn-frames.ts";
import { bundleLinkView } from "../src/link-view.ts";
import type { Reading } from "../src/reading.ts";
import { readingView } from "../src/reading-view.ts";
import { signatureReading } from "../src/signature-reading.ts";

const { publish, signatures } = loadIdentity([ed25519]);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const signedIdentity = await publish(root, { at: 0 });
const body = encodeMarkdownBody("a *word*");
const signature = await signatures.sign(body, root, signedIdentity);

const viewOf = (reading: Reading) =>
  readingView(
    reading,
    bundleLinkView(undefined, () => {}),
    new DrawnFrames(""),
  );

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

describe("the view of a reading", () => {
  it("says what the page reads the object as, above what it reads", () => {
    const view = viewOf({ kind: "read", as: signatureReading, value: signature });
    expect(textsOf(view, ".band")).toEqual(["Read by this page as a signature"]);
    expect(textsOf(view, "dt")).toEqual(["Identifier", "Key", "Object"]);
  });

  it("puts a body in a frame, and not its markup in the page", () => {
    const view = viewOf({ kind: "read", as: bodyReading, value: { link: body.link, blobs: [body] } });
    expect(textsOf(view, ".band")).toEqual(["Read by this page as the body of a post"]);
    expect(view.querySelectorAll("iframe")).toHaveLength(1);
    expect(view.querySelector("em")).toBeNull();
  });

  it("says why the page could not read the object", () => {
    const error = new Error(`the signature does not verify for ${body.link}`);
    const view = viewOf({ kind: "unread", as: signatureReading, error });
    expect(textsOf(view, "p")).toEqual(["Not read by this page as a signature", error.message]);
    expect(view.querySelector(".problem")).not.toBeNull();
  });

  it("names, as a link to follow, the link that a reading had no blob for", () => {
    const view = viewOf({ kind: "unread", as: signatureReading, error: new AbsentBlob(signedIdentity.link) });
    expect(textsOf(view, "p")).toEqual([
      "Not read by this page as a signature",
      `No blob is given for ${signedIdentity.link}.`,
    ]);
    expect(view.querySelector("a")?.getAttribute("href")).toBe(fragmentOf({ link: signedIdentity.link }));
    expect(view.querySelector(".problem")).toBeNull();
  });
});
