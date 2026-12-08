import type { Signature } from "@estoc/identity";
import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Actor } from "@estoc/people";
import { type Batch, joinedBatch } from "@estoc/store";
import { type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/task";
import { readLatestCardGivenBy } from "./latest-card.ts";
import { messageSchema } from "./message.ts";

export class WriteMessageTask implements Task<Signature> {
  readonly #actor: Actor;
  readonly #to: Link<unknown>;
  readonly #body: Link<unknown>;

  constructor(actor: Actor, to: Link<unknown>, body: Link<unknown>) {
    this.#actor = actor;
    this.#to = to;
    this.#body = body;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Signature> & { readonly batch: Batch }> {
    // why: a message is written only to one it can be sent to, though the card that says where is read
    // again each time the message is sent.
    await readLatestCardGivenBy(this.#to, this.#actor.identifier, reading.snapshot);
    const message = encodeObject(messageSchema, {
      to: new LinkValue(this.#to),
      body: new LinkValue(this.#body),
      at: reading.at,
    });
    const signature = await this.#actor.sign(message, reading);
    return {
      output: signature,
      batch: joinedBatch(
        { roots: [signature.link], blobs: [...signature.blobs, ...blobsOf(message)] },
        writtenObjectsOf([signature.link], reading.at),
      ),
    };
  }
}
