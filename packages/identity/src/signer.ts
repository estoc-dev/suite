import type { CurveScheme } from "./key/curves.ts";
import type { PublicKey } from "./key/interface.ts";
import { signingText } from "./signing-text.ts";

/** why: signing is asynchronous because a wallet stands behind a signer as a key in memory does. */
export interface Signer {
  readonly publicKey: PublicKey;
  sign(digest: Uint8Array, signedIdentity?: Uint8Array): Promise<Uint8Array>;
}

export class SoftwareSigner implements Signer {
  readonly publicKey: PublicKey;
  readonly #scheme: CurveScheme;
  readonly #secretKey: Uint8Array;

  private constructor(scheme: CurveScheme, secretKey: Uint8Array) {
    this.publicKey = { scheme, bytes: scheme.curve.publicKeyOf(secretKey) };
    this.#scheme = scheme;
    this.#secretKey = secretKey;
  }

  static fromSecretKey(scheme: CurveScheme, secretKey: Uint8Array): SoftwareSigner {
    return new SoftwareSigner(scheme, secretKey);
  }

  async sign(digest: Uint8Array, signedIdentity?: Uint8Array): Promise<Uint8Array> {
    const scheme = this.#scheme;
    return scheme.curve.sign(
      scheme.message(signingText(digest, signedIdentity), this.publicKey.bytes),
      this.#secretKey,
    );
  }
}
