import { type Blob, Closure, DecodedObject, decodeBlob, ExtendedScope, type Scope, TaggedObject } from "@estoc/object";
import {
  type CurveScheme,
  ed25519,
  eip191,
  type IdentityContent,
  identityKit,
  type Signer,
  solanaOffchain,
} from "../src/index.ts";

const noBlobs: Scope = { get: async () => undefined };

const { identities, signedIdentities } = identityKit;

export const schemes: readonly CurveScheme[] = [ed25519, eip191, solanaOffchain];
export const publish = (root: Signer, content: IdentityContent) =>
  signedIdentities.sign(identities.encode(root.publicKey, content), root);
export const objectReading = (blob: DecodedObject, ...blobs: Blob[]) =>
  new TaggedObject(
    blob,
    new ExtendedScope(
      noBlobs,
      blobs.map(({ bytes }) => decodeBlob(bytes)),
    ),
  );
export const sortedLinksOf = (blobs: Iterable<Blob>) => Array.from(blobs, (blob) => blob.link).sort();
export const readClosureBlobs = async (object: TaggedObject) => [...(await Closure.readFrom(object)).blobs.values()];
export const readFromClosureOf = async (object: TaggedObject) =>
  objectReading(new DecodedObject(object.bytes), ...(await readClosureBlobs(object)));
