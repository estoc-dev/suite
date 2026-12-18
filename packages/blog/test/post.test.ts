import { type Blob, encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { encodeMarkdownBody, markdownBodySchema, postSchema } from "../src/index.ts";

describe("a post", () => {
  it("links to its body", async () => {
    const body = encodeMarkdownBody("Most of our online identities depend on platforms.\n");
    const post = encodeObject(postSchema, {
      title: "Imagining the internet from offline",
      publishedOn: "2026-10-20",
      body: new LinkValue(body.link),
    });
    const reader = new Map<Link<unknown>, Blob>([post, body].map((blob) => [blob.link, blob]));

    const { data } = await readObject(reader, post.link, postSchema);
    expect((await readObject(reader, data.body.link, markdownBodySchema)).data).toEqual(body.data);
  });
});

describe("a Markdown body", () => {
  it("is an object of the Markdown body schema that holds its text", () => {
    const body = encodeMarkdownBody("## Identity\n");
    expect(body.schema.link).toBe(markdownBodySchema.link);
    expect(body.data).toEqual({ text: "## Identity\n" });
  });
});
