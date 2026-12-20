import { bodies } from "@estoc/blog";
import { type Blob, Closure, type Link } from "@estoc/object";
import { h } from "./dom.ts";
import type { ReadingAs } from "./reading.ts";

export const bodyReading: ReadingAs<{ readonly link: Link<unknown>; readonly blobs: readonly Blob[] }> = {
  name: "the body of a post",
  implementations: bodies,
  read: async (body) => ({
    link: body.link,
    blobs: Array.from((await Closure.readFrom(body)).blobs.values()),
  }),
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
