import { type PostData, postSchema } from "@estoc/blog";
import { EmbeddingView } from "./embedding-view.tsx";
import type { Embedding, Renderer } from "./renderer.ts";

interface PostReading {
  readonly post: PostData;
  readonly body: Embedding;
}

function PostView({ post: { title, description, publishedOn }, body }: PostReading) {
  return (
    <>
      <div className="post">
        <p className="title">{title}</p>
        <p className="note">
          <time>{publishedOn}</time>
        </p>
        {description !== undefined && <p>{description}</p>}
      </div>
      <EmbeddingView embedding={body} />
    </>
  );
}

export const postRenderer: Renderer<PostReading, typeof postSchema> = {
  name: "a post",
  schema: postSchema,
  read: async ({ data }, embed) => ({ post: data, body: await embed(data.body) }),
  viewOf: (reading) => ({ view: <PostView {...reading} /> }),
};
