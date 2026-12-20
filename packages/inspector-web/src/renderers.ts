import { Renderers } from "@estoc/inspector";
import { bodyRenderer } from "./body-renderer.ts";
import { postRenderer } from "./post-renderer.ts";
import { signatureRenderer } from "./signature-renderer.ts";

export const renderers = new Renderers([bodyRenderer, postRenderer, signatureRenderer]);
