import { type Bundle, decodeBundle } from "@estoc/bundle";
import { Aes128Gcm, CipherSuite, DhkemX25519HkdfSha256, HkdfSha256 } from "@hpke/core";
import { equalBytes } from "@noble/curves/utils.js";
import { base64urlnopad } from "@scure/base";

// why: HPKE (RFC 9180) in base mode, which seals to the receiver's key alone and so does not say who
// sealed. An authenticated mode would say it of the ciphertext, which a store does not keep once it
// is opened.
const suite = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes128Gcm() });
const encoder = new TextEncoder();
const messageInfo = encoder.encode("Estoc Message");

/**
 * why: the `info` names what is sealed and the origin that seals it, so a carrier can neither hand on a
 * message as a challenge, to have it opened, nor a challenge that another origin sealed.
 */
const challengeInfo = (origin: string) => encoder.encode(`Estoc Mailbox Key Challenge ${origin}`);

export interface SealedChallenge {
  readonly challenge: Uint8Array<ArrayBuffer>;
  isAnsweredBy(nonce: Uint8Array): boolean;
}

export class MailboxPublicKey {
  readonly bytes: Uint8Array;
  readonly #key: CryptoKey;

  private constructor(bytes: Uint8Array, key: CryptoKey) {
    this.bytes = bytes;
    this.#key = key;
  }

  static async decode(bytes: Uint8Array): Promise<MailboxPublicKey> {
    return new MailboxPublicKey(bytes, await suite.kem.deserializePublicKey(bytes));
  }

  seal(plaintext: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
    return this.#sealWith(messageInfo, plaintext);
  }

  /** why: an X25519 key signs nothing, so whoever holds its secret key shows it by opening what is sealed to it. */
  async sealChallenge(origin: string): Promise<SealedChallenge> {
    const nonce = crypto.getRandomValues(new Uint8Array(32));
    const challenge = await this.#sealWith(challengeInfo(origin), nonce);
    return { challenge, isAnsweredBy: (answer) => equalBytes(answer, nonce) };
  }

  async #sealWith(info: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
    const { enc, ct } = await suite.seal({ recipientPublicKey: this.#key, info }, plaintext);
    const ciphertext = new Uint8Array(enc.byteLength + ct.byteLength);
    ciphertext.set(new Uint8Array(enc));
    ciphertext.set(new Uint8Array(ct), enc.byteLength);
    return ciphertext;
  }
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
    return new MailboxKey({ privateKey, publicKey: await suite.kem.deserializePublicKey(publicKey) }, publicKey);
  }

  hasPublicKey(publicKey: Uint8Array): boolean {
    return equalBytes(publicKey, this.publicKey);
  }

  async open(ciphertext: Uint8Array): Promise<Bundle> {
    return decodeBundle(await this.#openWith(messageInfo, ciphertext));
  }

  openChallenge(challenge: Uint8Array, origin: string): Promise<Uint8Array> {
    return this.#openWith(challengeInfo(origin), challenge);
  }

  async #openWith(info: Uint8Array, ciphertext: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
    const { encSize } = suite.kem;
    try {
      const plaintext = await suite.open(
        { recipientKey: this.#keys, enc: ciphertext.subarray(0, encSize), info },
        ciphertext.subarray(encSize),
      );
      return new Uint8Array(plaintext);
    } catch (cause) {
      throw new Error("the ciphertext does not open with this key", { cause });
    }
  }
}
