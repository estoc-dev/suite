import type { Blob, Reader } from "@estoc/object";
import { bodyRenderer } from "./body-renderer.tsx";
import { postRenderer } from "./post-renderer.tsx";
import { Renderers, type Rendering } from "./renderer.ts";
import { signatureRenderer } from "./signature-renderer.tsx";

const renderers = new Renderers([bodyRenderer, postRenderer, signatureRenderer]);

export const readRendering = (blob: Blob, scope?: Reader): Promise<Rendering> => renderers.readRendering(blob, scope);
