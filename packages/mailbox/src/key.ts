import { type Bundle, decodeBundle } from "@estoc/bundle";
import { Aes128Gcm, CipherSuite, DhkemX25519HkdfSha256, HkdfSha256 } from "@hpke/core";
import { base64urlnopad } from "@scure/base";

// why: HPKE (RFC 9180) in base mode, which seals to the receiver's key alone and so does not say who
// sealed. An authenticated mode would say it of the ciphertext, which a store does not keep once it
// is opened.
const suite = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes128Gcm() });
const info = new TextEncoder().encode("Estoc Message");

export function publicKeyFrom(bytes: Uint8Array): Promise<CryptoKey> {
  return suite.kem.deserializePublicKey(bytes);
}

export async function seal(publicKey: CryptoKey, plaintext: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const { enc, ct } = await suite.seal({ recipientPublicKey: publicKey, info }, plaintext);
  const ciphertext = new Uint8Array(enc.byteLength + ct.byteLength);
  ciphertext.set(new Uint8Array(enc));
  ciphertext.set(new Uint8Array(ct), enc.byteLength);
  return ciphertext;
}

/**
 * why: the holder keeps the 32 secret bytes, as for a signer, rather than a key Web Crypto holds,
 * so the same key opens messages after a restart.
 */
export class MailboxKey {
  readonly publicKey: Uint8Array;
  readonly #keys: CryptoKeyPair;

  private constructor(keys: CryptoKeyPair, publicKey: Uint8Array) {
    this.#keys = keys;
    this.publicKey = publicKey;
  }

  static async fromSecretKey(secretKey: Uint8Array): Promise<MailboxKey> {
    const privateKey = await suite.kem.deserializePrivateKey(secretKey);
    // why: Web Crypto derives no X25519 public key on its own, but exports one in the JWK of a
    // private key.
    const { x } = await crypto.subtle.exportKey("jwk", privateKey);
    if (x === undefined) throw new Error("the JWK of an X25519 private key holds no public key");
    const publicKey = base64urlnopad.decode(x);
    return new MailboxKey({ privateKey, publicKey: await publicKeyFrom(publicKey) }, publicKey);
  }

  hasPublicKey(publicKey: Uint8Array): boolean {
    return publicKey.length === this.publicKey.length && this.publicKey.every((byte, at) => byte === publicKey[at]);
  }

  async open(ciphertext: Uint8Array): Promise<Bundle> {
    const { encSize } = suite.kem;
    let plaintext: ArrayBuffer;
    try {
      plaintext = await suite.open(
        { recipientKey: this.#keys, enc: ciphertext.subarray(0, encSize), info },
        ciphertext.subarray(encSize),
      );
    } catch (cause) {
      throw new Error("the ciphertext does not open with this key", { cause });
    }
    return decodeBundle(new Uint8Array(plaintext));
  }
}
