import type { Implementation } from "@estoc/object";
import { type DataOf, schema, string } from "@estoc/schema";
import type { Body } from "../../../src/index.ts";

export const markupBodySchema = schema("Markup Body", { markup: string() });

export const markupBody: Implementation<Body, DataOf<typeof markupBodySchema>> = {
  schema: markupBodySchema,
  read: ({ data }) => ({ html: data.markup }),
};
