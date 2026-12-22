import {
  Blob,
  bytesReadFor,
  CborSequence,
  type CborValue,
  ClosureSource,
  DecodedObject,
  type Link,
  objectFormat,
  TaggedObject,
} from "@estoc/object";
import { encode } from "cbor2";

/** must: a reader validates an object before relying on its fields and verifies a signature before relying on its signer. */
export class Bundle {
  readonly root: TaggedObject;
  readonly #blobs: ReadonlyMap<Link<unknown>, Blob>;

  constructor({ items }: CborSequence) {
    const root = parseRoot(items);
    this.#blobs = indexBlobs(root, items.slice(1).map(parseBlob));
    this.root = new TaggedObject(root, new ClosureSource([this], []));
  }

  get link(): Link<TaggedObject> {
    return this.root.link;
  }

  get(link: Link<unknown>): Blob | undefined {
    return this.#blobs.get(link);
  }

  blobs(): Iterable<Blob> {
    return this.#blobs.values();
  }
}

function checkRoot(root: Blob): void {
  try {
    new DecodedObject(root);
  } catch (cause) {
    throw new Error("the root of a bundle is an object", { cause });
  }
}

// why: cbor2 writes a Node Buffer as a map of its JSON.
function byteStringOf(bytes: Uint8Array): Uint8Array {
  return encode(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}

function joined(chunks: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(chunks.reduce((length, chunk) => length + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

export const bundleExtension = ".eof";

export function encodeBundle(root: Link<unknown>, blobs: Iterable<Blob>): Uint8Array<ArrayBuffer> {
  const givenLinks = new Set<Link<unknown>>();
  const otherBlobs: Uint8Array[] = [];
  let rootBlob: Blob | undefined;
  for (const blob of blobs) {
    const { link } = blob;
    if (givenLinks.has(link)) continue;
    givenLinks.add(link);
    if (link === root) rootBlob = blob;
    else otherBlobs.push(byteStringOf(blob.bytes));
  }
  if (rootBlob === undefined) throw new Error(`the blobs of a bundle hold its root, and ${root} is not among them`);
  checkRoot(rootBlob);
  return joined([rootBlob.bytes, ...otherBlobs]);
}

function parseRoot(items: readonly CborValue[]): DecodedObject {
  if (items.length === 0) throw new Error("the root of a bundle is an object, and the file holds none");
  try {
    return objectFormat.decode(bytesReadFor(items[0]));
  } catch (cause) {
    throw new Error("the root of a bundle is an object", { cause });
  }
}

function parseBlob(item: CborValue): Blob {
  if (!(item instanceof Uint8Array)) throw new Error("a blob after the root is a byte string");
  return new Blob(item);
}

function indexBlobs(root: DecodedObject, others: readonly Blob[]): ReadonlyMap<Link<unknown>, Blob> {
  const blobs = new Map<Link<unknown>, Blob>([[root.link, root]]);
  for (const blob of others) {
    if (blobs.has(blob.link)) throw new Error(`the file holds the blob ${blob.link} twice`);
    blobs.set(blob.link, blob);
  }
  return blobs;
}

/**
 * why: the blobs after the root have no limit in number or size but the length of the file, as
 * nothing in it is compressed and its length bounds what reading them takes.
 */
export function decodeBundle(file: Uint8Array): Bundle {
  return new Bundle(new CborSequence(file));
}
