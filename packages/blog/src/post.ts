import type { DataOf } from "@estoc/object";
import { date, link, optional, schema, string } from "@estoc/schema";

export const postSchema = schema("Post", {
  title: string(),
  description: optional(string()),
  publishedOn: date(),
  body: link(),
});

export type PostData = DataOf<typeof postSchema>;
