import type { InspectorPage } from "@estoc/inspector";
import { fragmentOf } from "./place.ts";

export const composeInspectorPage = (frameScript: string): InspectorPage => ({
  frameScript,
  blobSourceName: "the store",
  addressOf: (link) => fragmentOf({ blob: link }),
});
