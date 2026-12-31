import type { SchemaObject } from "@estoc/object";
import type { NamedFunction } from "@estoc/query";
import { verifiedSignaturesOfObject } from "./verified-signatures.ts";

export {
  type VerifiedSignatureData,
  verifiedSignatureSchema,
  verifiedSignaturesOf,
  verifiedSignaturesOver,
} from "./verified-signatures.ts";

export const peopleFunctions: readonly NamedFunction<SchemaObject>[] = [verifiedSignaturesOfObject];
