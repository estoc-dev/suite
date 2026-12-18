import { type PostData, postSchema } from "@estoc/blog";
import type { Renderer } from "@estoc/inspector";
import type { View } from "./view.ts";

export const postRenderer: Renderer<PostData, View> = {
  schema: postSchema,
  viewOf:
    ({ data: { title, description, publishedOn, body } }, { embed }) =>
    () => (
      <>
        <div class="post">
          <p class="post-title">{title}</p>
          {description !== undefined && <p>{description}</p>}
          <p class="muted">Published on {publishedOn}</p>
        </div>
        {embed(body.link)()}
      </>
    ),
};
