import { markdownBodySchema } from "@estoc/blog";
import { readReachedBlobs } from "@estoc/inspector";
import type { Blob, Link } from "@estoc/object";
import type { PageRenderer } from "./renderer.ts";
import { SandboxFrameView } from "./sandbox-frame-view.tsx";

export const bodyRenderer: PageRenderer<
  { readonly link: Link<unknown>; readonly blobs: readonly Blob[] },
  typeof markdownBodySchema
> = {
  name: "the body of a post",
  schema: markdownBodySchema,
  read: async ({ link }, { reader }) => ({ link, blobs: Array.from((await readReachedBlobs(reader, link)).values()) }),
  viewOf: ({ link, blobs }) => {
    // why: the frame is opened once the view is committed, so what it is asked is passed on to a promise made here.
    const { promise: isRead, resolve } = Promise.withResolvers<void>();
    return { view: <SandboxFrameView body={link} blobs={blobs} onShow={resolve} />, isRead };
  },
};
