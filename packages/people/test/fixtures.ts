import { type CurveScheme, identityKit, SoftwareSigner } from "@estoc/identity";

export const { signatures } = identityKit;

export const signer = (scheme: CurveScheme, fill = 1) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
