import type { Signature, SignedIdentityObject } from "@estoc/identity";
import type { Link } from "@estoc/object";
import type { Arrivals } from "@estoc/store";

export interface SeenIdentityVersions {
  /**
   * A root signs a crisis when it no longer relies on what it signed before, so the signatures by
   * an identity version before it are not honored, the root's own among them. Nor is a signature
   * that carries an identity version the reader does not hold: a device a wallet has just listed
   * signs by one the reader has not seen yet, so a reader receives the identity version a
   * signature carries before it asks.
   */
  honors(signature: Signature): Promise<boolean>;
}

/** Goes by the identity versions the reader holds, so one that their root signed later may be missing. */
export interface Person {
  readonly identifier: Link<unknown>;
  identityVersions(): Promise<readonly SignedIdentityObject[]>;
  current(): Promise<SignedIdentityObject>;
  hasSigned(signature: Signature): boolean;
}

export interface People extends SeenIdentityVersions {
  /** Undefined where the reader holds no identity version of `identifier`. */
  personIdentifiedBy(identifier: Link<unknown>): Promise<Person | undefined>;
  currentIdentityVersionOf(identifier: Link<unknown>): Promise<SignedIdentityObject>;
  /** An identity version that `arrivals` give no time for counts as come before any signature. */
  asOfArrival(arrivals: Arrivals): SeenIdentityVersions;
}
