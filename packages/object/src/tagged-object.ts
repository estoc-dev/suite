import { DecodedObject, tryDecodeObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, type BlobsInHand, blobAt, blobInHandAt, type Reader } from "./reader.ts";

/**
 * why: a blob reached by one path may link to what only another path gives, and a link names the same bytes
 * whatever gives them, so an object reads all of its closure from one source.
 */
export class ClosureSource {
  readonly #inHand: ReadonlySet<BlobsInHand>;
  readonly #readers: ReadonlySet<Reader>;

  constructor(inHand: Iterable<BlobsInHand>, readers: Iterable<Reader>) {
    this.#inHand = new Set(inHand);
    this.#readers = new Set(readers);
  }

  static joined(sources: readonly ClosureSource[]): ClosureSource {
    return new ClosureSource(
      sources.flatMap((source) => [...source.#inHand]),
      sources.flatMap((source) => [...source.#readers]),
    );
  }

  async read(link: Link<unknown>): Promise<Blob> {
    const blob = this.#blobInHandAt(link) ?? (await this.#blobReadAt(link));
    if (blob === undefined) throw new AbsentBlob(link);
    const object = tryDecodeObject(blob);
    return object === undefined ? blob : new TaggedObject(object, this);
  }

  #blobInHandAt(link: Link<unknown>): Blob | undefined {
    for (const inHand of this.#inHand) {
      const blob = blobInHandAt(inHand, link);
      if (blob !== undefined) return blob;
    }
    return undefined;
  }

  async #blobReadAt(link: Link<unknown>): Promise<Blob | undefined> {
    for (const reader of this.#readers) {
      const blob = await blobAt(reader, link);
      if (blob !== undefined) return blob;
    }
    return undefined;
  }
}

/** why: not exported from this package, as the source of an object reads blobs that are not in its closure as well. */
export let closureSourceOfObject: (object: TaggedObject) => ClosureSource;

export class TaggedObject extends DecodedObject {
  declare readonly link: Link<TaggedObject>;
  readonly #closureSource: ClosureSource;

  constructor(blob: Blob, closureSource: ClosureSource) {
    super(blob);
    this.#closureSource = closureSource;
  }

  async readLinkedBlob(link: Link<unknown>): Promise<Blob> {
    if (!this.links.includes(link)) throw new Error(`${this.link} does not link to ${link}`);
    return this.#closureSource.read(link);
  }

  static {
    closureSourceOfObject = (object) => object.#closureSource;
  }
}

/** why: apart from `ClosureSource`, which is exported, as it gives what the source of an object reads. */
export function closureSourceHolding(blob: Blob): ClosureSource {
  const held = new ClosureSource([new Map([[blob.link, blob]])], []);
  return blob instanceof TaggedObject ? ClosureSource.joined([held, closureSourceOfObject(blob)]) : held;
}

/**
 * why: refused, as an object made of the bytes with nothing in hand and no reader would hide that whoever gave them
 * left out what reads the blobs they link to.
 */
export const refusalOfObjectBytes = (blob: Blob): Error =>
  new Error(`${blob.link} is an object, and is given as bytes with nothing that reads what it links to`);
