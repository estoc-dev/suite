import { identityKit, type Signature, type SignedIdentityObject, type Signer } from "@estoc/identity";
import type { Keyring } from "@estoc/keyring";
import { type Bytes, blobsOf, type EncodedObject, type Link, LinkValue } from "@estoc/object";
import { type Actor, actorSigningWith, peopleView } from "@estoc/people";
import type { DataOf } from "@estoc/schema";
import { type Task, type Tasks, type View, writtenObjectsOf } from "@estoc/store";
import { recordedIdentityVersions } from "./recorded-identity-versions.ts";
import { recordedSignatures } from "./recorded-signatures.ts";

const { publish, signatures, signedIdentities } = identityKit;

/**
 * It records what it signs, which is how a service tells its own signatures from ones that only
 * came to its store.
 */
class Notary {
  readonly #actor: Actor;

  constructor(actor: Actor) {
    this.#actor = actor;
  }

  get identifier(): Link<unknown> {
    return this.#actor.identifier;
  }

  /** `blobs` hold what the closure of `object` takes besides the object and its schema. */
  async sign(object: EncodedObject, task: Task, blobs: readonly Bytes<unknown>[] = []): Promise<Signature> {
    const signature = await this.#actor.sign(object, task);
    await write(signature, task, [...blobsOf(object), ...blobs]);
    return signature;
  }

  async renew(link: Link<unknown>, task: Task): Promise<Link<unknown>> {
    const signature = await signatures.read(link, task);
    const people = await task.view(peopleView);
    if (await people.honors(signature)) return link;
    const recordedLinks = await (await task.view(recordedSignaturesView)).signaturesOver(signature.object);
    for (const recordedLink of recordedLinks) {
      if (recordedLink === link) continue;
      const recordedSignature = await signatures.read(recordedLink, task);
      if (await people.honors(recordedSignature)) return recordedLink;
    }
    const renewedSignature = await this.#actor.sign({ link: signature.object }, task);
    await write(renewedSignature, task);
    return renewedSignature.link;
  }
}

export type { Notary };

async function write(signature: Signature, task: Task, blobs: readonly Bytes<unknown>[] = []): Promise<void> {
  await task.write({ roots: [signature.link], blobs: [...signature.blobs, ...blobs] });
  await task.record(writtenObjectsOf([signature.link], task.at));
}

/**
 * Signs the first identity version of `root` unless the store holds one, and records the current
 * one, so that a notary loaded in a later task signs as that identity.
 */
export function setUpNotary(
  keyring: Pick<Keyring, "signerFor">,
  root: Link<unknown>,
  tasks: Tasks,
): Promise<SignedIdentityObject> {
  return tasks.run(async (task) => {
    const person = await (await task.view(peopleView)).personIdentifiedBy(root);
    const signedIdentity =
      (await person?.current()) ?? (await publish(await rootSigner(keyring, root, task), { at: task.at }));
    await task.write({ roots: [signedIdentity.link], blobs: signedIdentity.blobs });
    await task.record(writtenObjectsOf([signedIdentity.link], task.at));
    return signedIdentity;
  });
}

export async function loadNotary(keyring: Pick<Keyring, "signerFor">, task: Task): Promise<Notary> {
  const recorded = await (await task.view(recordedIdentityView)).signedIdentity();
  const { identifier, root } = recorded.identity;
  return new Notary(actorSigningWith(await rootSigner(keyring, root.link, task), identifier));
}

/**
 * The root is the one key that each identity version lists, so a version that the store takes in
 * while the service runs still lists the key that a notary signs by.
 */
async function rootSigner(keyring: Pick<Keyring, "signerFor">, root: Link<unknown>, task: Task): Promise<Signer> {
  const signer = await keyring.signerFor(root, task);
  if (signer === undefined) throw new Error(`the keyring does not hold the Secret Key of ${root}`);
  return signer;
}

const recordedIdentityView: View<
  DataOf<typeof recordedIdentityVersions.rowSchema>,
  { signedIdentity(): Promise<SignedIdentityObject> }
> = {
  index: recordedIdentityVersions,
  read: (rows, reader) => ({
    async signedIdentity() {
      const identifiers = new Set<Link<unknown>>();
      let recorded: Link<unknown> | undefined;
      for await (const { data } of rows.orderedBy("identifier", "signedIdentity")) {
        identifiers.add(data.identifier.link);
        recorded = data.signedIdentity.link;
      }
      if (recorded === undefined || identifiers.size > 1)
        throw new Error(
          `the store records identity versions of ${identifiers.size} identities, where a service takes one`,
        );
      return signedIdentities.read(recorded, reader);
    },
  }),
};

const recordedSignaturesView: View<
  DataOf<typeof recordedSignatures.rowSchema>,
  { signaturesOver(object: Link<unknown>): Promise<Link<unknown>[]> }
> = {
  index: recordedSignatures,
  read: (rows) => ({
    async signaturesOver(object) {
      const links: Link<unknown>[] = [];
      const recorded = rows.rowsWhere("object", new LinkValue(object));
      for await (const { data } of recorded.orderedBy("signature")) links.push(data.signature.link);
      return links;
    },
  }),
};
