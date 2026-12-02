import { identityKit, type Signature, type SignedIdentityObject } from "@estoc/identity";
import { blobsOf, type EncodedObject, type Link, LinkValue } from "@estoc/object";
import { type Actor, peopleIn, signaturesHonoredAsOfArrivalAmong, verifiedSignaturesOver } from "@estoc/people";
import { heldBlobs, joinedBatch, type Reading, type Task, type Tasks, writtenObjectsOf } from "@estoc/store";
import { latestMailboxGrantFrom, mailboxGrantsFrom, mailboxGrantTo } from "./grant.ts";
import { UndeliveredMessage } from "./mailbox.ts";
import type { Delivery, Post } from "./post.ts";
import type { MailboxData } from "./schema.ts";
import { signedIdentityArrivals } from "./signed-identity-arrivals.ts";

const signaturesHonoredAsOfArrival = signaturesHonoredAsOfArrivalAmong(
  verifiedSignaturesOver(heldBlobs),
  signedIdentityArrivals,
);

export class Correspondence {
  readonly #post: Pick<Post, "outbox">;
  readonly #actor: Actor;
  readonly #tasks: Tasks;

  constructor(post: Pick<Post, "outbox">, actor: Actor, tasks: Tasks) {
    this.#post = post;
    this.#actor = actor;
    this.#tasks = tasks;
  }

  readonly #signGrant: Task<
    { readonly to: SignedIdentityObject; readonly mailboxes: readonly Link<EncodedObject<MailboxData>>[] },
    Signature
  > = async ({ to, mailboxes }, reading) => {
    const current = await peopleIn(reading).currentIdentityVersionOf(to.identity.identifier);
    const grant = mailboxGrantTo(current, mailboxes, reading.at);
    const signature = await this.#actor.sign(grant, reading);
    return {
      output: signature,
      batch: joinedBatch(
        { roots: [signature.link], blobs: [...signature.blobs, ...blobsOf(grant), ...current.blobs] },
        writtenObjectsOf([signature.link], reading.at),
      ),
    };
  };

  grant(to: SignedIdentityObject, mailboxes: readonly Link<EncodedObject<MailboxData>>[]): Promise<Signature> {
    return this.#tasks.run(this.#signGrant, { to, mailboxes });
  }

  async send(to: SignedIdentityObject, root: Link<unknown>): Promise<Delivery[]> {
    const from = to.identity.identifier;
    const grant = await latestMailboxGrantFrom(from, this.#actor.identifier, await this.#tasks.reading());
    const mailboxes = grant?.object.data.mailboxes ?? [];
    if (mailboxes.length === 0)
      throw new UndeliveredMessage("gone", `${from} grants ${this.#actor.identifier} no mailbox`);
    const deliveries: Delivery[] = [];
    const turnedBack: UndeliveredMessage[] = [];
    for (const { link } of mailboxes) {
      try {
        deliveries.push(await (await this.#post.outbox(link)).send(root));
      } catch (error) {
        if (!(error instanceof UndeliveredMessage)) throw error;
        turnedBack.push(error);
      }
    }
    if (deliveries.length > 0) return deliveries;
    throw turnedBack.find(({ kind }) => kind === "later") ?? turnedBack[0];
  }

  /**
   * why: a message counts when its mailbox is in any grant of the actor to the signer that is
   * honored, not only the latest, so what came in before a move still reads as theirs.
   */
  async messageAt(mailbox: Link<EncodedObject>, bundle: Link<never>, reading: Reading): Promise<Signature | undefined> {
    const signature = await signatureAtRootOf(bundle, reading);
    if (signature === undefined || !(await isHonoredAsOfArrival(signature, reading))) return undefined;
    const signer = signature.signedIdentity.identity.identifier;
    for await (const { object } of mailboxGrantsFrom(this.#actor.identifier, signer, reading)) {
      if (object.data.mailboxes.some(({ link }) => link === mailbox)) return signature;
    }
    return undefined;
  }
}

// why: the closure is read first, so that a store that fails is told apart from a bundle that does not read.
async function signatureAtRootOf(bundle: Link<never>, reading: Reading): Promise<Signature | undefined> {
  const closure = await reading.closure(bundle);
  try {
    return await identityKit.signatures.read(bundle, { get: (link) => closure.get(link) });
  } catch {
    return undefined;
  }
}

async function isHonoredAsOfArrival({ link }: Signature, reading: Reading): Promise<boolean> {
  const rows = signaturesHonoredAsOfArrival.rowsWhere("signature", new LinkValue(link));
  for await (const _ of rows.boundTo(reading.snapshot)) return true;
  return false;
}
