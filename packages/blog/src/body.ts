import { type DataObject, encodeObject } from "@estoc/object";
import { type DataOf, schema, string } from "@estoc/schema";

export const markdownBodySchema = schema("Markdown Body", { text: string() });

export type MarkdownBodyData = DataOf<typeof markdownBodySchema>;

export function markdownBodyOf(text: string): DataObject<MarkdownBodyData> {
  return encodeObject(markdownBodySchema, { text });
}
