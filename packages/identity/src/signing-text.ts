import type { Link } from "@estoc/object";

/**
 * - why: the text does not say what the signature is for, as a login or a grant is an object of its own
 *   schema, and its link tells it from any other.
 * - why: the text names Estoc, so a wallet user asked elsewhere to sign it as, say, a login nonce can
 *   tell.
 */
export class SigningText {
  readonly text: string;

  private constructor(text: string) {
    this.text = text;
  }

  static fromIdentity(identity: Link<unknown>): SigningText {
    return new SigningText(`Estoc Object (${identity})`);
  }

  /**
   * why: a Signature links to the identity version it was made by. Without `by`, anyone who holds one could
   * put its bytes with another version of the same root, which gives one signing act a second link.
   */
  static fromObject(object: Link<unknown>, signedIdentity: Link<unknown>): SigningText {
    return new SigningText(`Estoc Object (${object}) by (${signedIdentity})`);
  }
}
