import { identityKit, type Signature, type SignedIdentityObject, type Signer } from "@estoc/identity";
import type { Keyring } from "@estoc/keyring";
import { type Bytes, blobsOf, type EncodedObject, type Link, LinkValue } from "@estoc/object";
import { type Actor, actorSigningWith, honoredSignaturesAmong, peopleIn, verifiedSignaturesOver } from "@estoc/people";
import {
  type Batch,
  joinedBatch,
  type Reading,
  recordedWrittenObjects,
  type Task,
  type TaskOutcome,
  writtenObjectsOf,
} from "@estoc/store";
import { recordedIdentityVersions } from "./recorded-identity-versions.ts";

const { publish, signatures } = identityKit;

const honoredRecordedSignatures = honoredSignaturesAmong(
  verifiedSignaturesOver(recordedWrittenObjects.linksAt("object")),
);

/**
 * why: it records what it signs, which is how a service tells its own signatures from ones that
 * only came to its store.
 */
class Notary {
  readonly #actor: Actor;

  constructor(actor: Actor) {
    this.#actor = actor;
  }

  get identifier(): Link<unknown> {
    return this.#actor.identifier;
  }

  readonly sign: Task<
    { readonly object: EncodedObject; readonly blobs?: readonly Bytes<unknown>[] | undefined },
    Signature
  > = async ({ object, blobs = [] }, reading) => {
    const signature = await this.#actor.sign(object, reading);
    return { output: signature, batch: batchWriting(signature, reading, [...blobsOf(object), ...blobs]) };
  };

  readonly renew: Task<Link<unknown>, Link<unknown>> = async (link, reading) => {
    const { object } = await signatures.read(link, reading);
    const honoredOverObject = honoredRecordedSignatures.rowsWhere("object", new LinkValue(object));
    const honoredLinks: Link<unknown>[] = [];
    for await (const { data } of honoredOverObject.boundTo(reading.snapshot).orderedBy("signature"))
      honoredLinks.push(data.signature.link);
    if (honoredLinks.includes(link)) return { output: link };
    const [honoredLink] = honoredLinks;
    if (honoredLink !== undefined) return { output: honoredLink };
    const renewedSignature = await this.#actor.sign({ link: object }, reading);
    return { output: renewedSignature.link, batch: batchWriting(renewedSignature, reading) };
  };
}

export type { Notary };

function batchWriting(
  written: { readonly link: Link<unknown>; readonly blobs: readonly Bytes<unknown>[] },
  { at }: Reading,
  blobs: readonly Bytes<unknown>[] = [],
): Batch {
  return joinedBatch(
    { roots: [written.link], blobs: [...written.blobs, ...blobs] },
    writtenObjectsOf([written.link], at),
  );
}

export async function setUpNotary(
  { keyring, root }: { readonly keyring: Pick<Keyring, "signerFor">; readonly root: Link<unknown> },
  reading: Reading,
): Promise<TaskOutcome<SignedIdentityObject>> {
  const person = await peopleIn(reading).personIdentifiedBy(root);
  const signedIdentity =
    (await person?.current()) ?? (await publish(await rootSigner(keyring, root, reading), { at: reading.at }));
  // why: the current identity version is recorded even when the store holds it, so that a notary
  // loaded later signs as that identity.
  return { output: signedIdentity, batch: batchWriting(signedIdentity, reading) };
}

export async function loadNotary(keyring: Pick<Keyring, "signerFor">, reading: Reading): Promise<Notary> {
  const identifiers = new Set<Link<unknown>>();
  for await (const { data } of recordedIdentityVersions.boundTo(reading.snapshot))
    identifiers.add(data.identifier.link);
  const [identifier] = identifiers;
  if (identifier === undefined || identifiers.size > 1)
    throw new Error(`the store records identity versions of ${identifiers.size} identities, where a service takes one`);
  return new Notary(actorSigningWith(await rootSigner(keyring, identifier, reading), identifier));
}

/**
 * why: the root is the one key that each identity version lists, so a version that the store takes in
 * while the service runs still lists the key that a notary signs by.
 */
async function rootSigner(keyring: Pick<Keyring, "signerFor">, root: Link<unknown>, reading: Reading): Promise<Signer> {
  const signer = await keyring.signerFor(root, reading);
  if (signer === undefined) throw new Error(`the keyring does not hold the Secret Key of ${root}`);
  return signer;
}
