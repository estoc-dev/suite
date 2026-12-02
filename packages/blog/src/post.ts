import { type DataOf, date, link, optional, schema, string } from "@estoc/schema";

export const postSchema = schema("Post", {
  title: string(),
  description: optional(string()),
  date: date(),
  body: link(),
});

export type PostData = DataOf<typeof postSchema>;
