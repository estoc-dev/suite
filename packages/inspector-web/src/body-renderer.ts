import { type MarkdownBodyData, markdownBody } from "@estoc/blog";
import type { Renderer } from "@estoc/inspector";
import { type Child, markup } from "./dom.ts";

export const markdownBodyRenderer: Renderer<MarkdownBodyData, Child> = {
  schema: markdownBody.schema,
  viewOf: async (object, { reader }) =>
    markup("div", { class: "rendered" }, (await markdownBody.read(object, reader)).html),
};
