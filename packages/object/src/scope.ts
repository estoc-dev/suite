import { DecodedObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";

export class AbsentBlob extends Error {
  override readonly name = "AbsentBlob";
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    super(`no blob is given for ${link}`);
    this.link = link;
  }
}

export class AbsentLinkedBlob extends AbsentBlob {
  readonly linkingObject: Link<unknown>;

  constructor(linkingObject: Link<unknown>, link: Link<unknown>) {
    super(link);
    this.linkingObject = linkingObject;
  }
}

type BlobLookup = (link: Link<unknown>) => Promise<Blob | undefined>;

const indexBlobs = (blobs: Iterable<Blob>): ReadonlyMap<Link<unknown>, Blob> =>
  new Map(Array.from(blobs, (blob) => [blob.link, blob]));

function* collectOutgoingLinks(
  blobs: ReadonlyMap<Link<unknown>, Blob>,
): Generator<readonly [object: DecodedObject, targetLink: Link<unknown>]> {
  for (const blob of blobs.values())
    if (blob instanceof DecodedObject) for (const link of blob.links) if (!blobs.has(link)) yield [blob, link];
}

export class Scope {
  readonly #blobAt: BlobLookup;

  /** must: a blob that `blobAt` gives links only to blobs that `blobAt` gives. */
  constructor(blobAt: BlobLookup) {
    this.#blobAt = blobAt;
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    const blob = await this.#blobAt(link);
    if (blob !== undefined && blob.link !== link) throw new Error(`the blob given for ${link} is another blob`);
    return blob;
  }

  joinedWith(upperScope: Scope): Scope {
    return new Scope(async (link) => (await upperScope.get(link)) ?? this.get(link));
  }

  /**
   * why: a link that this scope gives a blob for is followed no further, since this scope gives what that blob
   * links to.
   */
  async readExtended(blobs: Iterable<Blob>): Promise<Scope> {
    const upperBlobs = indexBlobs(blobs);
    // why: every lookup is waited for, and not only the first that fails, so that none goes on once this is over.
    const lookups = await Promise.allSettled(
      Array.from(collectOutgoingLinks(upperBlobs), async ([object, targetLink]) => {
        if ((await this.get(targetLink)) === undefined) throw new AbsentLinkedBlob(object.link, targetLink);
      }),
    );
    for (const lookup of lookups) if (lookup.status === "rejected") throw lookup.reason;
    return new Scope(async (link) => upperBlobs.get(link) ?? this.get(link));
  }
}

export const emptyScope = new Scope(async () => undefined);

/** must: an object among `blobs` links only to blobs that are among `blobs` or that `scope` gives. */
export class ExtendedScope extends Scope {
  constructor(scope: Scope, blobs: Iterable<Blob>) {
    const upperBlobs = indexBlobs(blobs);
    super(async (link) => upperBlobs.get(link) ?? scope.get(link));
  }
}
