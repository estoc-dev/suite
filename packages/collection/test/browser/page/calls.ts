import type { OriginFileSystem } from "@estoc/store/wasm";

export type Medium = OriginFileSystem | "memory";

export interface Put {
  readonly medium: Medium;
  readonly fileNamePrefix?: string;
  readonly texts: readonly string[];
}

export type Reply = { readonly heldTextsOfEach: readonly (readonly string[])[] } | { readonly error: string };
