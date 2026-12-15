import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

declare const target: unique symbol;
declare const marksBlob: unique symbol;

/**
 * why: what takes links has an overload for those of `unknown`. Where several kinds are given at once,
 * as in an array of the links of objects and signatures, TypeScript infers `T` from one kind and
 * refuses the others.
 */
export type Link<T> = `sha256:${string}` & { readonly [target]?: T };

/**
 * - must: `T`, what the bytes decode to, is a label and not a check: bytes read from a file or the
 *   network are made any `Blob<T>`.
 * - must: a blob holds the array it is made of, which may be kept by what made the blob and by what
 *   is given it; neither changes it afterwards.
 * - why: holds the array and is none, as a part cut from an array of a subclass is of that subclass
 *   too, and a part of the bytes of an object is no such object.
 */
export class Blob<T = never> {
  // why: private rather than a public symbol, which would survive spreading a value typed `Blob` with another link.
  declare private readonly [marksBlob]: true;
  readonly bytes: Uint8Array;
  readonly link: Link<T>;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.link = `sha256:${bytesToHex(sha256(bytes))}` as const;
  }
}

const linkText = /^sha256:[0-9a-f]{64}$/;

export function isLink(value: unknown): value is Link<never> {
  return typeof value === "string" && linkText.test(value);
}

export function digestOf(link: Link<unknown>): Uint8Array {
  return hexToBytes(link.slice("sha256:".length));
}
