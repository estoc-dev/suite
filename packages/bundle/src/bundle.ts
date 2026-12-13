import { Bytes, type Link, UntypedObject } from "@estoc/object";
import { encode, Tokenizer, Type } from "cborg";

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

// why: whether the value is an object is the object format's to say, once its bytes are set apart
// from the blobs after it.
function passValue(tokens: Tokenizer): void {
  const token = tokens.next();
  if (token.type.terminal) return;
  const items = Type.equals(token.type, Type.tag)
    ? 1
    : Type.equals(token.type, Type.map)
      ? token.value * 2
      : token.value;
  for (let item = 0; item < items; item++) passValue(tokens);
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
    else otherBlobs.push(encode(blob.bytes));
  }
  if (rootBlob === undefined) throw new Error(`the blobs of a bundle hold its root, and ${root} is not among them`);
  checkRoot(rootBlob);
  return joined([rootBlob.bytes, ...otherBlobs]);
}

/**
 * why: there is no limit but the length of the file, as nothing in it is compressed and its length
 * bounds what reading it takes.
 */
export function decodeBundle(file: Uint8Array): Bundle {
  const tokens = new Tokenizer(file, { strict: true, allowIndefinite: false });
  try {
    passValue(tokens);
  } catch (cause) {
    throw new Error("the root of a bundle is an object", { cause });
  }
  const root = new Bytes(file.subarray(0, tokens.pos()));
  checkRoot(root);
  const blobs = new Map<Link<unknown>, Bytes<unknown>>();
  while (!tokens.done()) {
    const token = tokens.next();
    if (!Type.equals(token.type, Type.bytes)) throw new Error("a blob after the root is a byte string");
    const blob = new Bytes<unknown>(token.value);
    const { link } = blob;
    if (link === root.link || blobs.has(link)) throw new Error(`the file holds the blob ${link} twice`);
    blobs.set(link, blob);
  }
  return new Bundle(root, blobs);
}
