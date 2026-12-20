import type { Reading, Renderer, Rendering } from "@estoc/inspector";
import type { SchemaObject } from "@estoc/object";
import type { ReactNode } from "react";

export type PageRenderer<T, S extends SchemaObject> = Renderer<void, ReactNode, T, S>;

export type PageReading = Reading<void, ReactNode>;

export type PageRendering = Rendering<void, ReactNode>;
