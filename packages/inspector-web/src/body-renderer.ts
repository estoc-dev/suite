import { markdownBodySchema } from "@estoc/blog";
import { readReachedBlobs } from "@estoc/inspector";
import type { Blob, Link } from "@estoc/object";
import { h } from "./dom.ts";
import type { PageRenderer } from "./renderer.ts";

export const bodyRenderer: PageRenderer<
  { readonly link: Link<unknown>; readonly blobs: readonly Blob[] },
  typeof markdownBodySchema
> = {
  name: "the body of a post",
  schema: markdownBodySchema,
  read: async ({ link }, { reader }) => ({ link, blobs: Array.from((await readReachedBlobs(reader, link)).values()) }),
  viewOf: ({ link, blobs }, { frames }) => {
    const view = h("div");
    const frame = frames.open(view);
    const isRead = frame.show(link, blobs).catch((error: unknown) => {
      frame.remove();
      throw error;
    });
    return { view, isRead };
  },
};
