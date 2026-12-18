import { Renderers } from "@estoc/inspector";
import { markdownBodyRenderer } from "./body-renderer.tsx";
import { postRenderer } from "./post-renderer.tsx";
import { signatureRenderer } from "./signature-renderer.tsx";
import type { View } from "./view.ts";

export const renderers = new Renderers<View>([markdownBodyRenderer, signatureRenderer, postRenderer]);
