import { markdownBodySchema } from "@estoc/blog";
import { Closure, type TaggedObject } from "@estoc/object";
import type { Renderer } from "./renderer.ts";
import { SandboxFrameView } from "./sandbox-frame-view.tsx";

export const bodyRenderer: Renderer<TaggedObject, typeof markdownBodySchema> = {
  name: "the body of a post",
  schema: markdownBodySchema,
  // why: the frame is shown after the reading is done, so the body is held as one that reads the closure that was
  // read, and asks no more of what it was read from.
  read: async (body, _embed, scope) => (await Closure.readFrom(body, scope)).root,
  viewOf: (body) => {
    // why: the frame is opened once the view is committed, so what it is asked is passed on to a promise made here.
    const { promise: isRead, resolve } = Promise.withResolvers<void>();
    return { view: <SandboxFrameView body={body} onShow={resolve} />, isRead };
  },
};
