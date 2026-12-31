import { linkOf } from "@estoc/object";
import { equalBytes } from "@noble/curves/utils.js";
import { type PublicKey, type Scheme, verify } from "./key/interface.ts";
import type { Signer } from "./signer.ts";
import { SigningText } from "./signing-text.ts";

// why: the two digests differ in the last byte alone, so a scheme that signs only the start of the text, as a
// curve that signs a hash does when given the text itself, verifies a signature over one for the other.
const text = new SigningText(linkOf(new Uint8Array(32).fill(1)));
const otherText = new SigningText(linkOf(Uint8Array.of(...new Uint8Array(31).fill(1), 2)));

export async function checkScheme(
  scheme: Scheme,
  signer: Signer,
  reencodeSignature: (signature: Uint8Array) => Uint8Array,
): Promise<readonly string[]> {
  const key: PublicKey = { scheme, bytes: signer.publicKey.bytes };
  const signature = await signer.sign(text);
  const twin = reencodeSignature(signature);
  const rules: readonly (readonly [boolean, string])[] = [
    [verify(key, text, signature), "a signature over an object does not verify"],
    [!verify(key, otherText, signature), "a signature over an object verifies for another"],
    [!equalBytes(twin, signature), "the reencoded signature is the signature itself"],
    [!verify(key, text, twin), "another encoding of a signature verifies"],
  ];
  return rules.filter(([isKept]) => !isKept).map(([, violation]) => violation);
}
