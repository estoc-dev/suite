import { type Blob, encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { bodies, encodeMarkdownBody, markdownBodySchema, postSchema } from "../src/index.ts";

const indexBlobs = (blobs: readonly Blob[]) => new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));

async function readHtml(text: string): Promise<string> {
  const body = encodeMarkdownBody(text);
  return (await bodies.read(body.link, indexBlobs([body]))).html;
}

describe("a post", () => {
  it("links to its body, which is read by the schema the body names", async () => {
    const body = encodeMarkdownBody("Most of our online identities depend on platforms.\n");
    const post = encodeObject(postSchema, {
      title: "Imagining the internet from offline",
      publishedOn: "2026-10-20",
      body: new LinkValue(body.link),
    });
    const reader = indexBlobs([post, body]);

    const { data } = await readObject(reader, post.link, postSchema);
    expect((await bodies.read(data.body.link, reader)).html).toBe(
      "<p>Most of our online identities depend on platforms.</p>\n",
    );
  });
});

describe("a Markdown body", () => {
  it("is an object of the Markdown body schema that holds its text", () => {
    const body = encodeMarkdownBody("## Identity\n");
    expect(body.schema.link).toBe(markdownBodySchema.link);
    expect(body.data).toEqual({ text: "## Identity\n" });
  });

  it("is read as a model that holds its object, and has as blobs the object and the closure of its schema", async () => {
    const object = encodeMarkdownBody("## Identity\n");
    const body = await bodies.read(object.link, indexBlobs([object]));
    expect(body.link).toBe(object.link);
    expect(body.object.data).toEqual({ text: "## Identity\n" });
    expect(body.blobs.map(({ link }) => link)).toEqual([
      object.link,
      ...markdownBodySchema.blobs.map(({ link }) => link),
    ]);
  });

  it("reads as headings, lists, links and code in HTML", async () => {
    expect(await readHtml("## Identity\n\n- `sign` is the [holder](https://estoc.dev)'s.\n")).toBe(
      '<h2>Identity</h2>\n<ul>\n<li><code>sign</code> is the <a href="https://estoc.dev">holder</a>\'s.</li>\n</ul>\n',
    );
    expect(await readHtml("```ts\nconst a = 1 < 2;\n```\n")).toBe(
      '<pre><code class="language-ts">const a = 1 &lt; 2;\n</code></pre>\n',
    );
  });

  it("reads HTML written in its text as text", async () => {
    expect(await readHtml("<script>alert(1)</script>\n")).toBe("&lt;script&gt;alert(1)&lt;/script&gt;\n");
  });
});

describe("a body written to a schema that is not listed", () => {
  it("is refused", async () => {
    const body = encodeObject(schema("Plain Body", { text: string() }), { text: "plain" });
    await expect(bodies.read(body.link, indexBlobs([body]))).rejects.toThrow("is not a schema read here");
  });
});
