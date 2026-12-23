import type { Blob, Link } from "./link.ts";

/** must: what reads from a reader asks `blobAt` or `readBlob`. */
export interface Reader {
  get(link: Link<unknown>): Promise<Blob | undefined>;
}

export class AbsentBlob extends Error {
  override readonly name = "AbsentBlob";
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    super(`no blob is given for ${link}`);
    this.link = link;
  }
}

export class GivenBlobs implements Reader {
  readonly #blobs: ReadonlyMap<Link<unknown>, Blob>;

  constructor(blobs: Iterable<Blob> = []) {
    this.#blobs = new Map(Array.from(blobs, (blob) => [blob.link, blob]));
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.#blobs.get(link);
  }
}

export const noBlobs: Reader = new GivenBlobs();

export function joinedReader(...readers: readonly Reader[]): Reader {
  return {
    async get(link) {
      for (const reader of readers) {
        const blob = await blobAt(reader, link);
        if (blob !== undefined) return blob;
      }
      return undefined;
    },
  };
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
