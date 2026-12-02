import { type DataOf, link, optional, schema, string } from "@estoc/schema";

/** must: a writer gives `date` as the day the post is published, written as in `2026-10-20`. */
export const postSchema = schema("Post", {
  title: string(),
  description: optional(string()),
  date: string(),
  body: link(),
});

export type PostData = DataOf<typeof postSchema>;
