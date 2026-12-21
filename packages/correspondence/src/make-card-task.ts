import type { Signature } from "@estoc/identity";
import { mailboxSchema } from "@estoc/mailbox";
import { DataObject, encodeObject, type Link, Reference } from "@estoc/object";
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
      mailbox: Reference.fromBlob(new DataObject(await reading.readObject(this.#mailbox), mailboxSchema)),
      at: reading.at,
    });
    const signature = await this.#actor.sign(card, reading);
    return {
      output: signature,
      batch: joinedBatch({ roots: [signature.object] }, writtenObjectsOf([signature.object], reading.at)),
    };
  }
}
