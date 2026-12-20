import type { Reading, Renderer, Rendering } from "@estoc/inspector";
import type { SchemaObject } from "@estoc/object";
import type { Child } from "./dom.ts";
import type { DrawnFrames } from "./drawn-frames.ts";
import type { LinkView } from "./link-view.ts";

export interface ReadingViews {
  readonly linkView: LinkView;
  readonly frames: DrawnFrames;
}

export type PageRenderer<T, S extends SchemaObject> = Renderer<ReadingViews, Child, T, S>;

export type PageReading = Reading<ReadingViews, Child>;

export type PageRendering = Rendering<ReadingViews, Child>;
