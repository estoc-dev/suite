import type { InspectorPage } from "@estoc/inspector";
import { fragmentOf } from "./place.ts";

export const composeInspectorPage = (frameScript: string): InspectorPage => ({
  frameScript,
  addressOf: (link) => fragmentOf({ blob: link }),
});
