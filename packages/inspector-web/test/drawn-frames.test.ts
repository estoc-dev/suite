// @vitest-environment happy-dom
import { encodeMarkdownBody } from "@estoc/blog";
import { describe, expect, it } from "vitest";
import { h } from "../src/dom.ts";
import { DrawnFrames } from "../src/drawn-frames.ts";

const body = encodeMarkdownBody("a *word*");

describe("the frames of what is drawn", () => {
  it("are removed with the showing of a body under way in one, and show nothing after", async () => {
    const frames = new DrawnFrames("", () => {});
    const parent = h("div");
    const first = frames.open(parent);
    const second = frames.open(parent);
    const shown = first.show(body.link, [body]);
    frames.removeAll();
    await expect(shown).rejects.toThrow();
    await expect(second.show(body.link, [body])).rejects.toThrow();
    expect(parent.children).toHaveLength(0);
  });
});
