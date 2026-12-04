import { type CurveScheme, identityKit } from "@estoc/identity";

export function curveSchemeNamed(name: string): CurveScheme {
  const scheme = identityKit.secretKeys.schemeNamed(name);
  if (scheme === undefined) throw new Error(`${name} is not the name of a scheme a curve signs in`);
  return scheme;
}
