import type { Signature, SignedIdentity } from "@estoc/identity";
import type { Link } from "@estoc/object";

export interface SeenIdentityVersions {
  /**
   * must: receive the identity version a signature carries before asking, as a signature is not honored
   * where the reader holds no version of its identity.
   */
  honors(signature: Signature): Promise<boolean>;
}

export interface Person {
  readonly identifier: Link<unknown>;
  current(): Promise<SignedIdentity>;
  hasSigned(signature: Signature): boolean;
}

export interface People extends SeenIdentityVersions {
  personIdentifiedBy(identifier: Link<unknown>): Promise<Person | undefined>;
  currentIdentityVersionOf(identifier: Link<unknown>): Promise<SignedIdentity>;
}
