import {
  Blob,
  byteStringIn,
  type CborItem,
  CborSequence,
  type Link,
  TaggedObject,
  taggedObjectIn,
} from "@estoc/object";
import { encode } from "cbor2";

/** must: a reader validates an object before relying on its fields and verifies a signature before relying on its signer. */
export class Bundle {
  readonly root: TaggedObject;
  readonly #blobs: ReadonlyMap<Link<unknown>, Blob<unknown>>;

  constructor(root: TaggedObject, blobs: ReadonlyMap<Link<unknown>, Blob<unknown>>) {
    this.root = root;
    this.#blobs = blobs;
  }

  /** why: the root may be any object, a signature included, so its link goes wherever a link to one type is taken. */
  get link(): Link<never> {
    return this.root.link as Link<never>;
  }

  get<T>(link: Link<T>): Blob<T> | undefined;
  get(link: Link<unknown>): Blob<unknown> | undefined;
  get(link: Link<unknown>): Blob<unknown> | undefined {
    return this.#blobs.get(link);
  }

  blobs(): Iterable<Blob<unknown>> {
    return this.#blobs.values();
  }
}

function checkRoot(root: Blob<unknown>): void {
  try {
    new TaggedObject(root);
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

export function encodeBundle(root: Link<unknown>, blobs: Iterable<Blob<unknown>>): Uint8Array<ArrayBuffer> {
  const givenLinks = new Set<Link<unknown>>();
  const otherBlobs: Uint8Array[] = [];
  let rootBlob: Blob<unknown> | undefined;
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

function rootIn(item: CborItem | undefined): TaggedObject {
  if (item === undefined) throw new Error("the root of a bundle is an object, and the file holds none");
  try {
    return taggedObjectIn(item);
  } catch (cause) {
    throw new Error("the root of a bundle is an object", { cause });
  }
}

function blobIn(item: CborItem): Blob<unknown> {
  const bytes = byteStringIn(item);
  if (bytes === undefined) throw new Error("a blob after the root is a byte string");
  return new Blob(bytes);
}

function blobsByLink(root: TaggedObject, others: readonly Blob<unknown>[]): ReadonlyMap<Link<unknown>, Blob<unknown>> {
  const blobs = new Map<Link<unknown>, Blob<unknown>>([[root.link, root]]);
  for (const blob of others) {
    if (blobs.has(blob.link)) throw new Error(`the file holds the blob ${blob.link} twice`);
    blobs.set(blob.link, blob);
  }
  return blobs;
}

function bundleIn({ items }: CborSequence): Bundle {
  const [rootItem, ...blobItems] = items;
  const root = rootIn(rootItem);
  return new Bundle(root, blobsByLink(root, blobItems.map(blobIn)));
}

/**
 * why: the blobs after the root have no limit in number or size but the length of the file, as
 * nothing in it is compressed and its length bounds what reading them takes.
 */
export function decodeBundle(file: Uint8Array): Bundle {
  return bundleIn(new CborSequence(file));
}
