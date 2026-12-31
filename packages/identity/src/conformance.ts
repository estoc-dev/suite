import { linkOf } from "@estoc/object";
import { equalBytes } from "@noble/curves/utils.js";
import { type PublicKey, type Scheme, verify } from "./key/interface.ts";
import type { Signer } from "./signer.ts";
import { SigningText } from "./signing-text.ts";

// why: the digests of a pair differ in the last byte alone, so the two texts have a long start in common, and a
// scheme that signs only the start of the text, as a curve that signs a hash does when given the text itself,
// verifies a signature over one for the other.
const object = linkOf(new Uint8Array(32).fill(1));
const otherObject = linkOf(Uint8Array.of(...new Uint8Array(31).fill(1), 2));
const signedIdentity = linkOf(new Uint8Array(32).fill(3));
const otherSignedIdentity = linkOf(Uint8Array.of(...new Uint8Array(31).fill(3), 4));

const identityText = SigningText.fromIdentity(object);
const otherIdentityText = SigningText.fromIdentity(otherObject);
const objectText = SigningText.fromObject(object, signedIdentity);
const objectTextByOther = SigningText.fromObject(object, otherSignedIdentity);

export async function checkScheme(
  scheme: Scheme,
  signer: Signer,
  reencoded: (signature: Uint8Array) => Uint8Array,
): Promise<readonly string[]> {
  const key: PublicKey = { scheme, bytes: signer.publicKey.bytes };
  const overIdentity = await signer.sign(identityText);
  const overObject = await signer.sign(objectText);
  const twin = reencoded(overIdentity);
  const rules: readonly (readonly [boolean, string])[] = [
    [verify(key, identityText, overIdentity), "a signature over an identity does not verify"],
    [verify(key, objectText, overObject), "a signature over an object does not verify"],
    [!verify(key, otherIdentityText, overIdentity), "a signature over an identity verifies for another"],
    [!verify(key, objectTextByOther, overObject), "a signature over an object verifies by another signed identity"],
    [!verify(key, identityText, overObject), "a signature over an object verifies for it as an identity"],
    [!verify(key, objectText, overIdentity), "a signature over an identity verifies for it as an object"],
    [!equalBytes(twin, overIdentity), "the reencoded signature is the signature itself"],
    [!verify(key, identityText, twin), "another encoding of a signature verifies"],
  ];
  return rules.filter(([isKept]) => !isKept).map(([, violation]) => violation);
}
