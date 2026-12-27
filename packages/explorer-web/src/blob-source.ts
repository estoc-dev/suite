import type { Blob, Link } from "@estoc/object";

/** why: the pages read at links that tell nothing of what they lead to, so a source of theirs need not tell it. */
export interface BlobSource {
  readBlob(link: Link<unknown>): Promise<Blob>;
}
