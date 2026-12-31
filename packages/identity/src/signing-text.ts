import type { Link } from "@estoc/object";

/**
 * - why: the text does not say what the signature is for, as a login or a grant is an object of its own
 *   schema, and its link tells it from any other.
 * - why: the text names Estoc, so a wallet user asked elsewhere to sign it as, say, a login nonce can
 *   tell.
 */
export class SigningText {
  readonly text: string;

  constructor(object: Link<unknown>) {
    this.text = `Estoc Object (${object})`;
  }
}
