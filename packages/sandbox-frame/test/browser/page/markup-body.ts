import type { Implementation } from "@estoc/object";
import { type DataOf, schema, string } from "@estoc/schema";
import type { Body } from "../../../src/index.ts";

export const markupBodySchema = schema("Markup Body", { markup: string() });

export type MarkupBodyData = DataOf<typeof markupBodySchema>;

export const markupBody: Implementation<Body, MarkupBodyData> = {
  schema: markupBodySchema,
  // why: a reading may import what it reads with only as a body comes, and the script of the frame is to
  // hold that module too.
  read: async ({ data }) => (await import("./markup-reading.ts")).readMarkup(data),
};
