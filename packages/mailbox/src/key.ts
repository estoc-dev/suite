import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import { Closure, type DataObject, encodeObject, type Reader, type TaggedObject } from "@estoc/object";
import { secretSchema } from "@estoc/schema";
import { sendableBlobs } from "@estoc/store";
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
  static readonly byteLength = suite.kem.publicKeySize;
  readonly bytes: Uint8Array;
  readonly #key: CryptoKey;

  private constructor(bytes: Uint8Array, key: CryptoKey) {
    this.bytes = bytes;
    this.#key = key;
  }

  static async decode(bytes: Uint8Array): Promise<MailboxPublicKey> {
    return new MailboxPublicKey(bytes, await suite.kem.deserializePublicKey(bytes));
  }

  async seal(object: TaggedObject, scope?: Reader): Promise<Uint8Array<ArrayBuffer>> {
    const { blobs } = await Closure.readFrom(object, scope);
    return this.#sealWith(messageInfo, encodeBundle(object.link, sendableBlobs(blobs.values())));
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

export class MailboxKey {
  readonly publicKey: Uint8Array;
  readonly secret: DataObject<typeof secretSchema>;
  readonly #privateKey: CryptoKey;

  private constructor(privateKey: CryptoKey, publicKey: Uint8Array, secret: DataObject<typeof secretSchema>) {
    this.#privateKey = privateKey;
    this.publicKey = publicKey;
    this.secret = secret;
  }

  /**
   * why: the secret key is 32 bytes that a store can keep, as for a signer, rather than a key that Web Crypto
   * makes and holds, so the same key opens messages after a restart.
   */
  static generate(): Promise<MailboxKey> {
    return MailboxKey.fromSecretKey(crypto.getRandomValues(new Uint8Array(32)));
  }

  static async fromSecretKey(secretKey: Uint8Array): Promise<MailboxKey> {
    const privateKey = await suite.kem.deserializePrivateKey(secretKey);
    // why: Web Crypto derives no X25519 public key on its own, but exports one in the JWK of a
    // private key.
    const { x } = await crypto.subtle.exportKey("jwk", privateKey);
    if (x === undefined) throw new Error("the JWK of an X25519 private key holds no public key");
    return new MailboxKey(privateKey, base64urlnopad.decode(x), encodeObject(secretSchema, { bytes: secretKey }));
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
        { recipientKey: this.#privateKey, enc: ciphertext.subarray(0, encSize), info },
        ciphertext.subarray(encSize),
      );
      return new Uint8Array(plaintext);
    } catch (cause) {
      throw new Error("the ciphertext does not open with this key", { cause });
    }
  }
}
