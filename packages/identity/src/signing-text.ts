import { bytesToHex } from "@noble/hashes/utils.js";

/**
 * - why: a key signs objects alone, and a login or a grant is an object too, so no signature passes
 *   for another kind. The text says what it is, so a wallet user asked elsewhere to sign it as, say, a
 *   login nonce can tell.
 * - why: the bare text is signed only when a root signs an identity, and the text with `by` otherwise.
 *   A root lists an agent without the agent's leave, so without `by` a signature the agent made for one
 *   identity would verify for another that lists it.
 */
export function signingText(digest: Uint8Array, signedIdentity?: Uint8Array): string {
  const text = `Estoc Object (sha256:${hexOf(digest)})`;
  return signedIdentity === undefined ? text : `${text} by (sha256:${hexOf(signedIdentity)})`;
}

function hexOf(digest: Uint8Array): string {
  if (digest.length !== 32) {
    throw new TypeError(`a SHA-256 digest is 32 bytes, got ${digest.length}`);
  }
  return bytesToHex(digest);
}
