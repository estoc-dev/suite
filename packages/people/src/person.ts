import type { Signature, SignedIdentityObject } from "@estoc/identity";
import type { Link } from "@estoc/object";

export interface SeenIdentityVersions {
  /**
   * must: receive the identity version a signature carries before asking, as a device a wallet has just
   * listed signs by one the reader may not have seen yet, and the latest one the reader holds does not
   * list it.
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
