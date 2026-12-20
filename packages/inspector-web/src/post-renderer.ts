import { type PostData, postSchema } from "@estoc/blog";
import { h } from "./dom.ts";
import { embeddedView } from "./reading-view.ts";
import type { PageRenderer, PageRendering } from "./renderer.ts";

export const postRenderer: PageRenderer<{ readonly post: PostData; readonly body: PageRendering }, typeof postSchema> =
  {
    name: "a post",
    schema: postSchema,
    read: async ({ data }, { embed }) => ({ post: data, body: await embed(data.body.link) }),
    viewOf: ({ post: { title, description, publishedOn }, body }, views) => ({
      view: [
        h(
          "div",
          { class: "post" },
          h("p", { class: "post-title" }, title),
          h("p", { class: "muted" }, h("time", { datetime: publishedOn }, publishedOn)),
          description !== undefined && h("p", null, description),
        ),
        embeddedView(body, views),
      ],
    }),
  };
