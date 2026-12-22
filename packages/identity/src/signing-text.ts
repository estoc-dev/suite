import type { Link } from "@estoc/object";

/**
 * why: a key signs objects alone, and a login or a grant is an object too, so no signature passes
 * for another kind. The text says what it is, so a wallet user asked elsewhere to sign it as, say, a
 * login nonce can tell.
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
   * why: a root lists an agent without the agent's leave, so without `by` a signature the agent made
   * for one identity would verify for another that lists it.
   */
  static fromObject(object: Link<unknown>, signedIdentity: Link<unknown>): SigningText {
    return new SigningText(`Estoc Object (${object}) by (${signedIdentity})`);
  }
}
