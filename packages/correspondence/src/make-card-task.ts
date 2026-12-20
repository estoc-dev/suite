import type { Signature } from "@estoc/identity";
import type { mailboxSchema } from "@estoc/mailbox";
import { blobsOf, type DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Actor } from "@estoc/people";
import { joinedBatch } from "@estoc/store";
import { type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/task";
import { cardSchema } from "./card.ts";

export class MakeCardTask implements Task<Signature> {
  readonly #actor: Actor;
  readonly #name: string;
  readonly #mailbox: Link<DataObject<typeof mailboxSchema>>;

  constructor(actor: Actor, name: string, mailbox: Link<DataObject<typeof mailboxSchema>>) {
    this.#actor = actor;
    this.#name = name;
    this.#mailbox = mailbox;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Signature>> {
    const card = encodeObject(cardSchema, {
      name: this.#name,
      mailbox: new LinkValue(this.#mailbox),
      at: reading.at,
    });
    const signature = await this.#actor.sign(card, reading);
    return {
      output: signature,
      batch: joinedBatch(
        { roots: [signature.link], blobs: [...signature.blobs, ...blobsOf(card)] },
        writtenObjectsOf([signature.link], reading.at),
      ),
    };
  }
}
