import type { Blob, Link, Scope } from "@estoc/object";

interface Batch {
  readonly links: Set<Link<unknown>>;
  readonly blobs: Promise<ReadonlyMap<Link<unknown>, Blob>>;
}

/**
 * why: a batch takes the gets made before a microtask runs and answers them together, since what reads the
 * blobs that one object links to makes its gets together, and gets that are answered together make their
 * next gets together as well.
 */
export class BatchingScope implements Scope {
  readonly #readBatch: (links: ReadonlySet<Link<unknown>>) => Promise<Iterable<Blob>>;
  #openBatch: Batch | undefined;

  /** must: `readBatch` gives the blobs of the links it is given that are held, and leaves out the rest. */
  constructor(readBatch: (links: ReadonlySet<Link<unknown>>) => Promise<Iterable<Blob>>) {
    this.#readBatch = readBatch;
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    this.#openBatch ??= this.#openedBatch();
    this.#openBatch.links.add(link);
    return (await this.#openBatch.blobs).get(link);
  }

  #openedBatch(): Batch {
    const links = new Set<Link<unknown>>();
    const blobs = Promise.resolve().then(async () => {
      this.#openBatch = undefined;
      return new Map(Array.from(await this.#readBatch(links), (blob) => [blob.link, blob]));
    });
    return { links, blobs };
  }
}
