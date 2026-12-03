import type { OriginFileSystem } from "../../../src/wasm.ts";

export interface Call {
  readonly fileSystem: OriginFileSystem;
  readonly texts: readonly string[];
}

export type Reply = { readonly heldTexts: readonly string[] } | { readonly error: string };
