import { Renderers } from "@estoc/inspector";
import { markdownBodyRenderer } from "./body-renderer.ts";
import type { Child } from "./dom.ts";
import { postRenderer } from "./post-renderer.ts";
import { signatureRenderer } from "./signature-renderer.ts";

export const renderers = new Renderers<Child>([markdownBodyRenderer, signatureRenderer, postRenderer]);
