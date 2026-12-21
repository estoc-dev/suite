import type { Signature } from "@estoc/identity";
import { encodeObject, type Link, Reference, type TaggedObject } from "@estoc/object";
import type { Actor } from "@estoc/people";
import { type Batch, joinedBatch } from "@estoc/store";
import { type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/task";
import { readLatestCardGivenBy } from "./latest-card.ts";
import { messageSchema } from "./message.ts";

export class WriteMessageTask implements Task<Signature> {
  readonly #actor: Actor;
  readonly #to: Link<unknown>;
  readonly #body: TaggedObject;

  constructor(actor: Actor, to: Link<unknown>, body: TaggedObject) {
    this.#actor = actor;
    this.#to = to;
    this.#body = body;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Signature> & { readonly batch: Batch }> {
    // why: a message is written only to one it can be sent to, though the card that says where is read
    // again each time the message is sent.
    await readLatestCardGivenBy(this.#to, this.#actor.identifier, reading.snapshot);
    const message = encodeObject(messageSchema, {
      to: Reference.fromBlob(await reading.readObject(this.#to)),
      body: Reference.fromBlob(this.#body),
      at: reading.at,
    });
    const signature = await this.#actor.sign(message, reading);
    return {
      output: signature,
      batch: joinedBatch({ roots: [signature.object] }, writtenObjectsOf([signature.object], reading.at)),
    };
  }
}
