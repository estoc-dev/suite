import { type MarkdownBodyData, markdownBodySchema } from "@estoc/blog";
import { type Implementation, Implementations, type Link } from "@estoc/object";
import { micromark } from "micromark";

export interface Body {
  readonly link: Link<unknown>;
  readonly html: string;
}

/** why: HTML in the text renders as text, not markup, so a post by anyone can be put on a page. */
export const markdownBody: Implementation<Body, MarkdownBodyData> = {
  schema: markdownBodySchema,
  read: ({ link, data }) => ({ link, html: micromark(data.text) }),
};

export const bodies = new Implementations([markdownBody]);
