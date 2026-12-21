import { bodies } from "@estoc/blog";
import { Closure, TaggedObject } from "@estoc/object";
import type { ReadingAs } from "./reading.ts";
import { SandboxFrameView } from "./sandbox-frame-view.tsx";

export const bodyReading: ReadingAs<TaggedObject> = {
  name: "the body of a post",
  implementations: bodies,
  // why: the frame is shown after the reading is done, so the body is held as one that reads the closure that was
  // read, and asks no more of what it was read from.
  read: async (body) => new TaggedObject(body, await Closure.readFrom(body)),
  viewOf: (body) => {
    // why: the frame is opened once the view is committed, so what it is asked is passed on to a promise made here.
    const { promise: isRead, resolve } = Promise.withResolvers<void>();
    return { view: <SandboxFrameView body={body} onShow={resolve} />, isRead };
  },
};
