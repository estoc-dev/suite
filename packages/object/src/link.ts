import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

declare const target: unique symbol;
declare const marksBlob: unique symbol;

export type Link<T> = `sha256:${string}` & { readonly [target]?: T };

/**
 * - must: a blob holds the array it is made of, which may be kept by what made the blob and by what
 *   is given it; neither changes it afterwards.
 * - why: holds a `Uint8Array` and does not extend it, as a slice of a subclass is an instance of that
 *   subclass too, and part of a blob is not that blob.
 */
export abstract class Blob {
  // why: private rather than a public symbol, which would survive spreading a value typed `Blob` with another link.
  declare private readonly [marksBlob]: true;
  readonly bytes: Uint8Array;
  readonly link: Link<unknown>;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.link = computeLink(bytes);
  }
}

const linkText = /^sha256:[0-9a-f]{64}$/;

export function isLink(value: unknown): value is Link<unknown> {
  return typeof value === "string" && linkText.test(value);
}

export function digestOf(link: Link<unknown>): Uint8Array {
  return hexToBytes(link.slice("sha256:".length));
}

export function computeLink(bytes: Uint8Array): Link<unknown> {
  return linkOf(sha256(bytes));
}

export function linkOf(digest: unknown): Link<unknown> {
  if (!(digest instanceof Uint8Array) || digest.length !== 32) throw new Error("a link is the 32 bytes of a SHA-256");
  return `sha256:${bytesToHex(digest)}` as const;
}
