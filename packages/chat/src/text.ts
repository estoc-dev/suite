import { type DataOf, schema, string } from "@estoc/schema";

export const textSchema = schema("Text", { text: string() });

export type TextData = DataOf<typeof textSchema>;
