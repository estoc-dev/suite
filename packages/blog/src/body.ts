import { type DataObject, encodeObject, type Implementation, Implementations } from "@estoc/object";
import type { Body } from "@estoc/sandbox-frame";
import { type DataOf, schema, string } from "@estoc/schema";
import { micromark } from "micromark";

export const markdownBodySchema = schema("Markdown Body", { text: string() });

export type MarkdownBodyData = DataOf<typeof markdownBodySchema>;

export const markdownBody: Implementation<Body, MarkdownBodyData> = {
  schema: markdownBodySchema,
  read: ({ data }) => ({ html: micromark(data.text) }),
};

export function encodeMarkdownBody(text: string): DataObject<MarkdownBodyData> {
  return encodeObject(markdownBodySchema, { text });
}

export const bodies = new Implementations([markdownBody]);
