import { bodies } from "@estoc/blog";
import { readReachedBlobs } from "@estoc/inspector";
import type { Blob, Link } from "@estoc/object";
import { h } from "./dom.ts";
import type { ReadingAs } from "./reading.ts";

export const bodyReading: ReadingAs<{ readonly link: Link<unknown>; readonly blobs: readonly Blob[] }> = {
  name: "the body of a post",
  implementations: bodies,
  read: async ({ link }, reader) => ({ link, blobs: Array.from((await readReachedBlobs(reader, link)).values()) }),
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
