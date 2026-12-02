import type { Signature, SignedIdentityObject } from "@estoc/identity";
import type { Link } from "@estoc/object";

export interface SeenIdentityVersions {
  /**
   * must: receive the identity version a signature carries before asking, as one the reader does not
   * hold is not honored, and a device a wallet has just listed signs by one the reader has not seen yet.
   */
  honors(signature: Signature): Promise<boolean>;
}

export interface Person {
  readonly identifier: Link<unknown>;
  current(): Promise<SignedIdentityObject>;
  hasSigned(signature: Signature): boolean;
}

export interface People extends SeenIdentityVersions {
  personIdentifiedBy(identifier: Link<unknown>): Promise<Person | undefined>;
  currentIdentityVersionOf(identifier: Link<unknown>): Promise<SignedIdentityObject>;
}
