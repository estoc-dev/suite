import {
  type Blob,
  blobsOf,
  type DataObject,
  encodeObject,
  type Implementation,
  Implementations,
  Model,
} from "@estoc/object";
import type { Body } from "@estoc/sandbox-frame";
import { type DataOf, schema, string } from "@estoc/schema";
import { micromark } from "micromark";

export const markdownBodySchema = schema("Markdown Body", { text: string() });

export type MarkdownBodyData = DataOf<typeof markdownBodySchema>;

export class MarkdownBody extends Model<MarkdownBodyData> implements Body {
  get html(): string {
    return micromark(this.object.data.text);
  }

  get blobs(): readonly Blob[] {
    return blobsOf(this.object);
  }
}

export const markdownBody: Implementation<MarkdownBody, MarkdownBodyData> = {
  schema: markdownBodySchema,
  read: (object) => new MarkdownBody(object),
};

export function encodeMarkdownBody(text: string): DataObject<MarkdownBodyData> {
  return encodeObject(markdownBodySchema, { text });
}

export const bodies = new Implementations([markdownBody]);
