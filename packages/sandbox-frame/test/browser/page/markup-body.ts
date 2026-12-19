import type { Implementation } from "@estoc/object";
import { type DataOf, schema, string } from "@estoc/schema";
import type { Body } from "../../../src/index.ts";

export const markupBodySchema = schema("Markup Body", { markup: string() });

export type MarkupBodyData = DataOf<typeof markupBodySchema>;

export const markupBody: Implementation<Body, MarkupBodyData> = {
  schema: markupBodySchema,
  // why: the import is dynamic, as the test is of whether the script of the frame holds a module that a
  // reading imports as it runs.
  read: async ({ data }) => (await import("./markup-reading.ts")).readMarkup(data),
};
