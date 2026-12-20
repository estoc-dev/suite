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
import { schema, string } from "@estoc/schema";
import { micromark } from "micromark";

export const markdownBodySchema = schema("Markdown Body", { text: string() });

export class MarkdownBody extends Model<typeof markdownBodySchema> implements Body {
  get html(): string {
    return micromark(this.object.data.text);
  }

  get blobs(): readonly Blob[] {
    return blobsOf(this.object);
  }
}

const markdownBody: Implementation<MarkdownBody, typeof markdownBodySchema> = {
  schema: markdownBodySchema,
  read: (object) => new MarkdownBody(object),
};

export function encodeMarkdownBody(text: string): DataObject<typeof markdownBodySchema> {
  return encodeObject(markdownBodySchema, { text });
}

export const bodies = new Implementations([markdownBody]);
