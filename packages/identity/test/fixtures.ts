import { Blob, Closure, ClosureSource, TaggedObject } from "@estoc/object";
import {
  type CurveScheme,
  ed25519,
  eip191,
  type IdentityContent,
  identityKit,
  type Signer,
  solanaOffchain,
} from "../src/index.ts";

const { identities, signedIdentities } = identityKit;

export const schemes: readonly CurveScheme[] = [ed25519, eip191, solanaOffchain];
export const publish = (root: Signer, content: IdentityContent) =>
  signedIdentities.sign(identities.encode(root.publicKey, content), root);
export const byLink = (blobs: Iterable<Blob>) => new Map(Array.from(blobs, (blob) => [blob.link, blob]));
export const objectReading = (blob: Blob, ...blobs: Blob[]) =>
  new TaggedObject(blob, new ClosureSource([byLink(blobs)], []));
export const sortedLinksOf = (blobs: Iterable<Blob>) => Array.from(blobs, (blob) => blob.link).sort();
export const readClosureBlobs = async (object: TaggedObject) => [...(await Closure.readFrom(object)).blobs.values()];
export const readFromClosureOf = async (object: TaggedObject) =>
  objectReading(new Blob(object.bytes), ...(await readClosureBlobs(object)));
