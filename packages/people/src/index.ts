import type { SchemaObject } from "@estoc/object";
import type { NamedFunction } from "@estoc/query";
import { verifiedSignaturesOfObject } from "./verified-signatures.ts";

export {
  type VerifiedSignatureData,
  verifiedSignatureSchema,
  verifiedSignaturesOf,
  verifiedSignaturesOver,
} from "./verified-signatures.ts";

/** must: the function table of a queryable that reads the rows declared here holds each of these. */
export const peopleFunctions: readonly NamedFunction<SchemaObject>[] = [verifiedSignaturesOfObject];
