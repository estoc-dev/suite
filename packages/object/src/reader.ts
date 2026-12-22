import type { Blob, Link } from "./link.ts";

/** must: what reads from a reader asks `blobAt` or `readBlob`, which refuse a blob that the link does not name. */
export interface Reader {
  get(link: Link<unknown>): Blob | undefined | Promise<Blob | undefined>;
  /** must: true only of a blob that `get` gives without reading it, as an object is sent with each blob it has in hand. */
  hasInHand?(link: Link<unknown>): boolean;
}

export class AbsentBlob extends Error {
  override readonly name = "AbsentBlob";
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    super(`no blob is given for ${link}`);
    this.link = link;
  }
}

export async function blobAt(reader: Reader, link: Link<unknown>): Promise<Blob | undefined> {
  const blob = await reader.get(link);
  if (blob !== undefined && blob.link !== link) throw new Error(`the blob given for ${link} is another blob`);
  return blob;
}

export async function readBlob(reader: Reader, link: Link<unknown>): Promise<Blob> {
  const blob = await blobAt(reader, link);
  if (blob === undefined) throw new AbsentBlob(link);
  return blob;
}
