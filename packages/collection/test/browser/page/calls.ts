export type Medium = "directory" | "memory";

export interface Put {
  readonly medium: Medium;
  readonly directory?: string;
  readonly fileNamePrefix?: string;
  readonly texts: readonly string[];
}

export interface PutBeside {
  readonly heldTexts: readonly string[];
  readonly besideTexts: readonly string[];
}

export interface Attachment {
  readonly connection: Pick<Put, "medium" | "directory">;
  readonly directory: string;
}

export type Call =
  | { readonly puts: readonly Put[] }
  | { readonly putBeside: PutBeside }
  | { readonly attachment: Attachment };

export type Reply = { readonly textsOfEach: readonly (readonly string[])[] } | { readonly error: string };
