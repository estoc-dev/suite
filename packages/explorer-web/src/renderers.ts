import { Renderers } from "@estoc/inspector";
import { bodyRenderer } from "./body-renderer.tsx";
import { postRenderer } from "./post-renderer.tsx";
import { signatureRenderer } from "./signature-renderer.tsx";

export const renderers = new Renderers([bodyRenderer, postRenderer, signatureRenderer]);
