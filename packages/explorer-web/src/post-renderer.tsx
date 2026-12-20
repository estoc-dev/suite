import { type PostData, postSchema } from "@estoc/blog";
import { EmbeddedView } from "./reading-view.tsx";
import type { PageRenderer, PageRendering } from "./renderer.ts";

export const postRenderer: PageRenderer<{ readonly post: PostData; readonly body: PageRendering }, typeof postSchema> =
  {
    name: "a post",
    schema: postSchema,
    read: async ({ data }, { embed }) => ({ post: data, body: await embed(data.body.link) }),
    viewOf: ({ post: { title, description, publishedOn }, body }) => ({
      view: (
        <>
          <div className="post">
            <p className="post-title">{title}</p>
            <p className="muted">
              <time dateTime={publishedOn}>{publishedOn}</time>
            </p>
            {description !== undefined && <p>{description}</p>}
          </div>
          <EmbeddedView rendering={body} />
        </>
      ),
    }),
  };
