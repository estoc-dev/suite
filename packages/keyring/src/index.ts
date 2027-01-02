import type { Service } from "@estoc/task";
import { signingService } from "./signing.ts";

export { createIdentity } from "./create-identity.ts";
export { generateKey } from "./generate-key.ts";
export { heldKeys } from "./held-keys.ts";
export { recordedSignedObjects, type SignedObjectData, signedObjectSchema, signObjectSchema } from "./signing.ts";

export const keyringServices: readonly Service[] = [signingService];
