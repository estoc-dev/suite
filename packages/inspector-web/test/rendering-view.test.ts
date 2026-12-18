// @vitest-environment happy-dom
import { markdownBodyOf, markdownBodySchema, postSchema } from "@estoc/blog";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import { inspectLink } from "@estoc/inspector";
import { Blob, DataObject, encodeObject, type Link, LinkValue, ObjectValue, objectFormat } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { assert, describe, expect, it, vi } from "vitest";
import { fragmentOf } from "../src/address.ts";
import { h } from "../src/dom.ts";
import { bundleLinkView } from "../src/link-view.ts";
import { renderers } from "../src/renderers.ts";
import { fileContextOf, renderingView } from "../src/rendering-view.ts";

const linkView = bundleLinkView(undefined, () => {});

async function viewAt(link: Link<unknown>, ...blobs: readonly Blob[]): Promise<HTMLElement> {
  const file = new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));
  const inspection = await inspectLink(link, file, renderers.schemas);
  assert.instanceOf(inspection, DataObject);
  return h("div", null, renderingView(inspection, fileContextOf(file, linkView)));
}

const viewOf = (object: Blob, ...others: readonly Blob[]) => viewAt(object.link, object, ...others);

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

const body = markdownBodyOf("## Identity\n");
const post = encodeObject(postSchema, {
  title: "Identity",
  description: "Who signs.",
  publishedOn: "2026-10-20",
  body: new LinkValue(body.link),
});

describe("the view of a rendering", () => {
  it("is of nothing for an object of a schema that no renderer of the page takes", async () => {
    const noteSchema = schema("Note", { text: string() });
    const view = await viewOf(encodeObject(noteSchema, { text: "a note" }), ...noteSchema.blobs);
    expect(view.childNodes).toHaveLength(0);
  });

  it("is of nothing for an object of a schema of the title of a body that has another field", async () => {
    const lookalike = schema("Markdown Body", { text: string(), more: string() });
    const view = await viewOf(encodeObject(lookalike, { text: "## Identity\n", more: "" }), ...lookalike.blobs);
    expect(view.childNodes).toHaveLength(0);
  });

  it("is of the Markdown of a body, with HTML written in it shown as text", async () => {
    const view = await viewOf(markdownBodyOf("a *word* and <b>markup</b>"));
    await vi.waitFor(() => expect(textsOf(view, ".band")).toEqual(["Rendered by this page"]));
    expect(textsOf(view, ".rendered em")).toEqual(["word"]);
    expect(view.querySelector(".rendered b")).toBeNull();
  });
});

describe("the view of a post", () => {
  it("has its title, its description and its date, then its body at the link to it", async () => {
    const view = await viewOf(post, body);
    await vi.waitFor(() => expect(textsOf(view, ".embedded .rendered h2")).toEqual(["Identity"]));
    expect(textsOf(view, ".post p")).toEqual(["Identity", "Who signs.", "Published on 2026-10-20"]);
    expect(textsOf(view, ".band")).toEqual(["Rendered by this page", `Markdown Body ${body.link}`]);
    expect(view.querySelector(".embedded a")?.getAttribute("href")).toBe(fragmentOf({ link: body.link }));
  });

  it("has its title and its date where no blob is given for its body, and says so in the place of the body", async () => {
    const view = await viewOf(post);
    await vi.waitFor(() => expect(textsOf(view, ".embedded p")).toEqual([body.link, "No blob is given for it."]));
    expect(textsOf(view, ".post p")).toEqual(["Identity", "Who signs.", "Published on 2026-10-20"]);
  });

  it.each([
    ["bytes that are not an object", new Blob(Uint8Array.of(0, 10, 255))],
    ["an object of a schema it has no renderer of", encodeObject(schema("Album", { name: string() }), { name: "" })],
    [
      "a body whose data does not fit",
      new Blob(objectFormat.encode(new ObjectValue(markdownBodySchema.link, { text: 7 }))),
    ],
  ])("says in the place of its body that the page does not render %s", async (_, linked) => {
    const linking = encodeObject(postSchema, {
      title: "Identity",
      publishedOn: "2026-10-20",
      body: new LinkValue(linked.link),
    });
    const view = await viewOf(linking, linked);
    await vi.waitFor(() =>
      expect(textsOf(view, ".embedded p")).toEqual([linked.link, "This page does not render it."]),
    );
    expect(textsOf(view, ".post p")).toEqual(["Identity", "Published on 2026-10-20"]);
  });
});

describe("the view of a signature over a post", async () => {
  const { publish, signatures } = loadIdentity([ed25519]);
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
  const signature = await signatures.sign(post, root, await publish(root, { at: 1763078400000 }));

  it("has the signature, then the post, then the body of the post", async () => {
    const view = await viewAt(signature.link, ...signature.blobs, post, body);
    await vi.waitFor(() => expect(textsOf(view, ".embedded .embedded .rendered h2")).toEqual(["Identity"]));
    expect(textsOf(view, ".band")).toEqual([
      "Rendered by this page",
      `Post ${post.link}`,
      `Markdown Body ${body.link}`,
    ]);
    expect(textsOf(view, ".rendering > .head dt")).toEqual(["Identifier", "Key", "Object"]);
  });

  it("has the signature where the file leaves out the post, and says so in the place of the post", async () => {
    const view = await viewAt(signature.link, ...signature.blobs);
    await vi.waitFor(() => expect(textsOf(view, ".embedded p")).toEqual([post.link, "No blob is given for it."]));
    expect(textsOf(view, ".band")[0]).toBe("Rendered by this page");
  });
});
