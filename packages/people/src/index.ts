import type { Service } from "@estoc/task";
import { signatureVerificationService } from "./signature-verifications.ts";

export { signatureVerificationSchema } from "./signature-verifications.ts";
export {
  type VerifiedSignatureData,
  verifiedSignatureSchema,
  verifiedSignaturesOf,
  verifiedSignaturesOver,
} from "./verified-signatures.ts";

export const peopleServices: readonly Service[] = [signatureVerificationService];
