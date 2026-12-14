import { Bytes, type Link, UntypedObject } from "@estoc/object";
import { decodeSequence, encode, getEncoded, SequenceEvents } from "cbor2";

/** must: a reader validates an object before relying on its fields and verifies a signature before relying on its signer. */
export class Bundle {
  /** why: any object, a signature included, so neither it nor its link names a type. */
  readonly root: Bytes<never>;
  readonly #blobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>;

  constructor(root: Bytes<never>, blobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>) {
    this.root = root;
    this.#blobs = new Map([[root.link, root], ...blobs]);
  }

  get link(): Link<never> {
    return this.root.link;
  }

  get<T>(link: Link<T>): Bytes<T> | undefined;
  get(link: Link<unknown>): Bytes<unknown> | undefined;
  get(link: Link<unknown>): Bytes<unknown> | undefined {
    return this.#blobs.get(link);
  }

  blobs(): Iterable<Bytes<unknown>> {
    return this.#blobs.values();
  }
}

function checkRoot(root: Bytes<unknown>): void {
  try {
    new UntypedObject(root);
  } catch (cause) {
    throw new Error("the root of a bundle is an object", { cause });
  }
}

/** why: the root is read whole by cbor2 as the first item of the file, rather than measured, so that it ends where a reader of CBOR ends it. */
function rootOf(file: Uint8Array): Bytes<never> {
  let bytes: Uint8Array | undefined;
  try {
    bytes = getEncoded(decodeSequence(file, { ignoreGlobalTags: true, saveOriginal: true }).next().value);
  } catch (cause) {
    throw new Error("the root of a bundle is an object", { cause });
  }
  if (bytes === undefined) throw new Error("the root of a bundle is an object");
  const root = new Bytes<never>(bytes);
  checkRoot(root);
  return root;
}

const byteStringType = 2;
const indefiniteLength = 31;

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

export function encodeBundle(root: Link<unknown>, blobs: Iterable<Bytes<unknown>>): Uint8Array<ArrayBuffer> {
  const givenLinks = new Set<Link<unknown>>();
  const otherBlobs: Uint8Array[] = [];
  let rootBlob: Bytes<unknown> | undefined;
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

/**
 * why: the blobs after the root have no limit in number or size but the length of the file, as
 * nothing in it is compressed and its length bounds what reading them takes.
 */
export function decodeBundle(file: Uint8Array): Bundle {
  const root = rootOf(file);
  const blobs = new Map<Link<unknown>, Bytes<unknown>>();
  const events = new SequenceEvents(file.subarray(root.bytes.length), { requirePreferred: true });
  for (let event = events.read(); event !== undefined; event = events.read()) {
    const [type, info, value] = event;
    if (type !== byteStringType || info === indefiniteLength)
      throw new Error("a blob after the root is a byte string of definite length");
    const blob = new Bytes<unknown>(value as Uint8Array);
    const { link } = blob;
    if (link === root.link || blobs.has(link)) throw new Error(`the file holds the blob ${link} twice`);
    blobs.set(link, blob);
  }
  return new Bundle(root, blobs);
}
