import { bodies } from "@estoc/blog";
import { Closure, type TaggedObject } from "@estoc/object";
import { h } from "./dom.ts";
import type { ReadingAs } from "./reading.ts";

export const bodyReading: ReadingAs<TaggedObject> = {
  name: "the body of a post",
  implementations: bodies,
  read: async (body) => (await Closure.readFrom(body)).root,
  viewOf: (body, { frames }) => {
    const view = h("div");
    const frame = frames.open(view);
    const isRead = frame.show(body).catch((error: unknown) => {
      frame.remove();
      throw error;
    });
    return { view, isRead };
  },
};
