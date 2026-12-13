import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

declare const target: unique symbol;
declare const marksBytes: unique symbol;

/**
 * why: what takes links has an overload for those of `unknown`. Where several kinds are given at once,
 * as in an array of the links of objects and signatures, TypeScript infers `T` from one kind and
 * refuses the others.
 */
export type Link<T> = `sha256:${string}` & { readonly [target]?: T };

/**
 * - must: `T`, what the bytes decode to, is a label and not a check: bytes read from a file or the
 *   network are made any `Bytes<T>`.
 * - must: what is given bytes may keep the array itself, and so may what gave them; neither changes
 *   it afterwards.
 * - why: holds the array and is none, as a part cut from an array of a subclass is of that subclass
 *   too, and a part of the bytes of an object is no such object.
 */
export class Bytes<T = never> {
  // why: keeps a link beside bytes it was not worked out of from passing as these where the types are checked.
  declare readonly [marksBytes]: true;
  readonly bytes: Uint8Array;
  #link: Link<T> | undefined;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  get link(): Link<T> {
    this.#link ??= `sha256:${bytesToHex(sha256(this.bytes))}` as const;
    return this.#link;
  }
}

const linkText = /^sha256:[0-9a-f]{64}$/;

export function isLink(value: unknown): value is Link<never> {
  return typeof value === "string" && linkText.test(value);
}

export function digestOf(link: Link<unknown>): Uint8Array {
  return hexToBytes(link.slice("sha256:".length));
}
