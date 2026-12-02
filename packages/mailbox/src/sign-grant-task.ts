import type { Signature, SignedIdentityObject } from "@estoc/identity";
import { blobsOf, type EncodedObject, type Link } from "@estoc/object";
import { type Actor, peopleIn } from "@estoc/people";
import { joinedBatch, type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/store";
import { mailboxGrantTo } from "./grant.ts";
import type { MailboxData } from "./schema.ts";

export class SignGrantTask implements Task<Signature> {
  readonly #actor: Actor;
  readonly #to: SignedIdentityObject;
  readonly #mailboxes: readonly Link<EncodedObject<MailboxData>>[];

  constructor(actor: Actor, to: SignedIdentityObject, mailboxes: readonly Link<EncodedObject<MailboxData>>[]) {
    this.#actor = actor;
    this.#to = to;
    this.#mailboxes = mailboxes;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Signature>> {
    const current = await peopleIn(reading).currentIdentityVersionOf(this.#to.identity.identifier);
    const grant = mailboxGrantTo(current, this.#mailboxes, reading.at);
    const signature = await this.#actor.sign(grant, reading);
    return {
      output: signature,
      batch: joinedBatch(
        { roots: [signature.link], blobs: [...signature.blobs, ...blobsOf(grant), ...current.blobs] },
        writtenObjectsOf([signature.link], reading.at),
      ),
    };
  }
}
