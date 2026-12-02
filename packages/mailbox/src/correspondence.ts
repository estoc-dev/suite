import { identityKit, type Signature, type SignedIdentityObject } from "@estoc/identity";
import { blobsOf, type EncodedObject, type Link } from "@estoc/object";
import { type Actor, peopleView, type SeenIdentityVersions } from "@estoc/people";
import { arrivalsIn, type Task, type Tasks, writtenObjectsOf } from "@estoc/store";
import { grantSeriesView, mailboxGrantTo } from "./grant.ts";
import { UndeliveredMessage } from "./mailbox.ts";
import type { Delivery, Post } from "./post.ts";
import type { MailboxData } from "./schema.ts";
import { signedIdentityArrivals } from "./signed-identity-arrivals.ts";

export class Correspondence {
  readonly #post: Pick<Post, "outbox">;
  readonly #actor: Actor;
  readonly #tasks: Tasks;

  constructor(post: Pick<Post, "outbox">, actor: Actor, tasks: Tasks) {
    this.#post = post;
    this.#actor = actor;
    this.#tasks = tasks;
  }

  grant(to: SignedIdentityObject, mailboxes: readonly Link<EncodedObject<MailboxData>>[]): Promise<Signature> {
    return this.#tasks.run(async (task) => {
      const current = await (await task.view(peopleView)).currentIdentityVersionOf(to.identity.identifier);
      const grant = mailboxGrantTo(current, mailboxes, task.at);
      const signature = await this.#actor.sign(grant, task);
      await task.write({
        roots: [signature.link],
        blobs: [...signature.blobs, ...blobsOf(grant), ...current.blobs],
      });
      await task.record(writtenObjectsOf([signature.link], task.at));
      return signature;
    });
  }

  async send(to: SignedIdentityObject, root: Link<unknown>): Promise<Delivery[]> {
    const from = to.identity.identifier;
    const mailboxes = await this.#tasks.run(async (task) => {
      const series = await task.view(grantSeriesView);
      const grant = await series.grantFrom(from, this.#actor.identifier, await peopleAsOfArrivalIn(task));
      return grant?.object.data.mailboxes ?? [];
    });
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
   * A message counts when its mailbox is in any grant of the actor to the signer that is honored,
   * not only the latest, so what came in before a move still reads as theirs.
   */
  messageAt(mailbox: Link<EncodedObject>, bundle: Link<never>): Promise<Signature | undefined> {
    return this.#tasks.run(async (task) => {
      const signature = await signatureAtRootOf(bundle, task);
      if (signature === undefined) return undefined;
      const peopleAsOfArrival = await peopleAsOfArrivalIn(task);
      if (!(await peopleAsOfArrival.honors(signature))) return undefined;
      const series = await task.view(grantSeriesView);
      const signer = signature.signedIdentity.identity.identifier;
      for await (const { object } of series.grantsFrom(this.#actor.identifier, signer, peopleAsOfArrival)) {
        if (object.data.mailboxes.some(({ link }) => link === mailbox)) return signature;
      }
      return undefined;
    });
  }
}

// The closure is read first, so that a store that fails is told apart from a bundle that does not read.
async function signatureAtRootOf(bundle: Link<never>, task: Task): Promise<Signature | undefined> {
  const closure = await task.closure(bundle);
  try {
    return await identityKit.signatures.read(bundle, { get: (link) => closure.get(link) });
  } catch {
    return undefined;
  }
}

async function peopleAsOfArrivalIn(task: Task): Promise<SeenIdentityVersions> {
  const people = await task.view(peopleView);
  return people.asOfArrival(arrivalsIn(signedIdentityArrivals.boundTo(task.snapshot)));
}
