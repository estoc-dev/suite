import type { Signature } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import { blobsOf, type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Actor } from "@estoc/people";
import { type Batch, joinedBatch, type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/store";
import { latestCardGivenBy } from "./latest-card.ts";
import { messageSchema } from "./message.ts";

export interface WrittenMessage {
  readonly message: Signature;
  readonly mailbox: Link<EncodedObject<MailboxData>>;
}

export class WriteMessageTask implements Task<WrittenMessage> {
  readonly #actor: Actor;
  readonly #to: Link<unknown>;
  readonly #body: Link<unknown>;

  constructor(actor: Actor, to: Link<unknown>, body: Link<unknown>) {
    this.#actor = actor;
    this.#to = to;
    this.#body = body;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<WrittenMessage> & { readonly batch: Batch }> {
    // why: the card is read by the reading the message is signed at, so where the message is to be
    // sent is of the state of the store that it was written in.
    const card = await latestCardGivenBy(this.#to, this.#actor.identifier, reading.snapshot);
    if (card === undefined)
      throw new Error(
        `the store recorded no card of ${this.#to}, and took none that it gave to ${this.#actor.identifier}`,
      );
    const message = encodeObject(messageSchema, {
      to: new LinkValue(this.#to),
      body: new LinkValue(this.#body),
      at: reading.at,
    });
    const signature = await this.#actor.sign(message, reading);
    return {
      output: { message: signature, mailbox: card.mailbox },
      batch: joinedBatch(
        { roots: [signature.link], blobs: [...signature.blobs, ...blobsOf(message)] },
        writtenObjectsOf([signature.link], reading.at),
      ),
    };
  }
}
