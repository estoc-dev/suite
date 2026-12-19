import type { Blob, Link } from "@estoc/object";
import { equalBytes } from "@noble/curves/utils.js";
import { signingText } from "../signing-text.ts";

/**
 * - why: the framing belongs to the scheme, as a key kept in a chain wallet signs only in that
 *   chain's off-chain message framing, and a verifier does not accept a framing its holder did not choose.
 * - must: a scheme accepts one valid encoding of one signing act. Signatures are stored and hashed as
 *   bytes, and a second encoding would give the same act a second link.
 * - must: a scheme frames the text as it is, not rewritten, so a key that signs it signs what it says.
 * - must: a plugin takes this package as a peer dependency, so a program holds one copy of it; a
 *   key's scheme is compared as a value.
 * - must: trust a plugin's code as the application that picks it. A scheme is picked by the link of
 *   its schema, so a plugin with a bug wrongly accepts signatures by keys in its own scheme alone.
 */
export interface Scheme {
  readonly name: string;
  readonly publicKeyLength: number;
  verify(signature: Uint8Array, text: string, publicKey: Uint8Array): boolean;
}

export interface PublicKey {
  readonly scheme: Scheme;
  readonly bytes: Uint8Array;
}

export type KeyData = { readonly publicKey: Uint8Array };

export interface KeyObject extends PublicKey {
  readonly link: Link<unknown>;
  readonly blobs: readonly Blob[];
}

export function verify(
  key: PublicKey,
  digest: Uint8Array,
  signature: Uint8Array,
  signedIdentity?: Uint8Array,
): boolean {
  const { scheme, bytes: publicKey } = key;
  return (
    publicKey.length === scheme.publicKeyLength &&
    scheme.verify(signature, signingText(digest, signedIdentity), publicKey)
  );
}

export function isSameKey(a: PublicKey, b: PublicKey): boolean {
  return a.scheme === b.scheme && equalBytes(a.bytes, b.bytes);
}
