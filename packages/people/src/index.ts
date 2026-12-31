import type { SchemaObject } from "@estoc/object";
import type { NamedFunction } from "@estoc/query";
import { identityVersionsOfObject } from "./identity-versions.ts";
import { verifiedSignaturesOfObject } from "./verified-signatures.ts";

export {
  type IdentityVersionData,
  identityVersionSchema,
  identityVersions,
  identityVersionsOver,
} from "./identity-versions.ts";
export {
  type VerifiedSignatureData,
  verifiedSignatureSchema,
  verifiedSignaturesOf,
  verifiedSignaturesOver,
} from "./verified-signatures.ts";

export const peopleFunctions: readonly NamedFunction<SchemaObject>[] = [
  identityVersionsOfObject,
  verifiedSignaturesOfObject,
];
