import { type CurveScheme, identityKit, SoftwareSigner } from "@estoc/identity";
import { Closure, type DecodedObject, emptyScope, TaggedObject } from "@estoc/object";

export { publish } from "../../identity/test/fixtures.ts";
export const { keys, signatures, signedIdentities } = identityKit;

export const signer = (scheme: CurveScheme, fill = 1) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));

export async function objectLinkingTo(
  blob: DecodedObject,
  ...linkedObjects: readonly TaggedObject[]
): Promise<TaggedObject> {
  const closures = await Promise.all(linkedObjects.map((object) => Closure.readFrom(object)));
  const closureBlobs = closures.flatMap((closure) => [...closure.blobs.values()]);
  return new TaggedObject(blob, await emptyScope.readExtended(closureBlobs));
}
