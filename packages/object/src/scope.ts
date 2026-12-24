import type { Blob, Link } from "./link.ts";

/**
 * - must: a scope that gives an object gives every blob of its closure.
 * - must: what reads from a scope asks `blobAt` or `readBlob`.
 */
export interface Scope {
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

export const emptyScope: Scope = { get: async () => undefined };

/** must: an object among `blobs` links to blobs that are among them or that `scope` gives. */
export class ExtendedScope implements Scope {
  readonly #scope: Scope;
  readonly #blobs: ReadonlyMap<Link<unknown>, Blob>;

  constructor(scope: Scope, blobs: Iterable<Blob>) {
    this.#scope = scope;
    this.#blobs = new Map(Array.from(blobs, (blob) => [blob.link, blob]));
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.#blobs.get(link) ?? blobAt(this.#scope, link);
  }
}

export function joinedScope(...scopes: readonly Scope[]): Scope {
  return {
    async get(link) {
      for (const scope of scopes) {
        const blob = await blobAt(scope, link);
        if (blob !== undefined) return blob;
      }
      return undefined;
    },
  };
}

export async function blobAt(scope: Scope, link: Link<unknown>): Promise<Blob | undefined> {
  const blob = await scope.get(link);
  if (blob !== undefined && blob.link !== link) throw new Error(`the blob given for ${link} is another blob`);
  return blob;
}

export async function readBlob(scope: Scope, link: Link<unknown>): Promise<Blob> {
  const blob = await blobAt(scope, link);
  if (blob === undefined) throw new AbsentBlob(link);
  return blob;
}
