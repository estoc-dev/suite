import type { Blob, Link, Scope } from "@estoc/object";

interface Batch {
  readonly links: Set<Link<unknown>>;
  readonly blobs: Promise<ReadonlyMap<Link<unknown>, Blob>>;
}

/**
 * why: a batch takes the gets made before a microtask runs, since what reads the rows of a page makes a get
 * for each row before it waits for one of them.
 */
export class BatchingScope implements Scope {
  readonly #readBatch: (links: ReadonlySet<Link<unknown>>) => Promise<Iterable<Blob>>;
  #openBatch: Batch | undefined;

  /** must: `readBatch` gives the blobs of the links it is given that are held, and leaves out the rest. */
  constructor(readBatch: (links: ReadonlySet<Link<unknown>>) => Promise<Iterable<Blob>>) {
    this.#readBatch = readBatch;
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    this.#openBatch ??= this.#startBatch();
    this.#openBatch.links.add(link);
    return (await this.#openBatch.blobs).get(link);
  }

  #startBatch(): Batch {
    const links = new Set<Link<unknown>>();
    const blobs = Promise.resolve().then(async () => {
      this.#openBatch = undefined;
      return new Map(Array.from(await this.#readBatch(links), (blob) => [blob.link, blob]));
    });
    return { links, blobs };
  }
}
