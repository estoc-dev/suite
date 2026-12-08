import type { OriginFileSystem } from "@estoc/store/wasm";

export type Medium = OriginFileSystem | "memory";

export interface Put {
  readonly medium: Medium;
  readonly directory?: string;
  readonly fileNamePrefix?: string;
  readonly texts: readonly string[];
}

export interface PutBeside {
  readonly medium: OriginFileSystem;
  readonly databaseName: string;
  readonly texts: readonly string[];
}

export type Call = { readonly puts: readonly Put[] } | { readonly putBeside: PutBeside };

export type Reply = { readonly textsOfEach: readonly (readonly string[])[] } | { readonly error: string };
