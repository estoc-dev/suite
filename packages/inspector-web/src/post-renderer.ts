import { type PostData, postSchema } from "@estoc/blog";
import type { Renderer } from "@estoc/inspector";
import { type Child, h } from "./dom.ts";

export const postRenderer: Renderer<PostData, Child> = {
  schema: postSchema,
  viewOf: ({ data: { title, description, publishedOn, body } }, { embed }) => [
    h(
      "div",
      { class: "post" },
      h("p", { class: "post-title" }, title),
      description !== undefined && h("p", null, description),
      h("p", { class: "muted" }, `Published on ${publishedOn}`),
    ),
    embed(body.link),
  ],
};
