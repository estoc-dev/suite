import { schema, string } from "@estoc/schema";

export const textSchema = schema("Text", { text: string() });
