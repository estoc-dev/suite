import { linkOf } from "@estoc/object";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { describe, expect, it } from "vitest";
import {
  ed25519,
  eip191,
  isSameKey,
  type PublicKey,
  SigningText,
  SoftwareSigner,
  solanaOffchain,
  verify,
} from "../src/index.ts";

const text = new SigningText(linkOf(Uint8Array.from({ length: 32 }, (_, i) => i)));
const ed25519Signer = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const secp256k1Signer = SoftwareSigner.fromSecretKey(eip191, new Uint8Array(32).fill(1));

describe("a key whose public key is not in its scheme's form", () => {
  it("verifies nothing with an uncompressed secp256k1 key", async () => {
    const compressedBytes = secp256k1Signer.publicKey.bytes;
    const uncompressedBytes = secp256k1.Point.fromBytes(compressedBytes).toBytes(false);
    const key: PublicKey = { scheme: eip191, bytes: uncompressedBytes };
    expect(verify(key, text, await secp256k1Signer.sign(text))).toBe(false);
  });

  it("verifies nothing with a public key of the length another scheme uses", async () => {
    const key: PublicKey = { scheme: ed25519, bytes: secp256k1Signer.publicKey.bytes };
    expect(verify(key, text, await ed25519Signer.sign(text))).toBe(false);
  });

  it("verifies nothing, without throwing, with bytes that are not a point on the curve", () => {
    const signature = new Uint8Array(64).fill(1);
    const offCurve: PublicKey[] = [
      { scheme: ed25519, bytes: Uint8Array.of(2, ...new Uint8Array(31)) },
      { scheme: ed25519, bytes: new Uint8Array(32).fill(0xff) },
      { scheme: eip191, bytes: Uint8Array.of(0x02, ...new Uint8Array(32).fill(0xff)) },
    ];
    for (const key of offCurve) expect(verify(key, text, signature)).toBe(false);
  });

  it("verifies nothing with an Ed25519 public key of small order", () => {
    const neutral = Uint8Array.of(1, ...new Uint8Array(31));
    const anyMessage = Uint8Array.of(...neutral, ...new Uint8Array(32));
    expect(verify({ scheme: ed25519, bytes: neutral }, text, anyMessage)).toBe(false);
  });
});

describe("isSameKey", () => {
  it("holds for the same bytes in the same scheme, held in different arrays", () => {
    const { scheme, bytes } = ed25519Signer.publicKey;
    expect(isSameKey(ed25519Signer.publicKey, { scheme, bytes: bytes.slice() })).toBe(true);
  });

  it("does not hold for the same bytes in another scheme", () => {
    const solana = SoftwareSigner.fromSecretKey(solanaOffchain, new Uint8Array(32).fill(1));
    expect(isSameKey(ed25519Signer.publicKey, solana.publicKey)).toBe(false);
  });

  it("does not hold for other bytes in the same scheme", () => {
    const other = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
    expect(isSameKey(ed25519Signer.publicKey, other.publicKey)).toBe(false);
  });
});
