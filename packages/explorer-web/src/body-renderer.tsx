import { type MarkdownBodyData, markdownBody } from "@estoc/blog";
import type { Renderer } from "@estoc/inspector";
import type { View } from "./view.ts";

export const markdownBodyRenderer: Renderer<MarkdownBodyData, View> = {
  schema: markdownBody.schema,
  async viewOf(object, { reader }) {
    const { html } = await markdownBody.read(object, reader);
    // why: the markup is what `markdownBody` rendered, which shows HTML written in the text as text.
    return () => <div class="rendered" innerHTML={html} />;
  },
};
