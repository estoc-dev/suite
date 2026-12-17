import type { Signature } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import { blobsOf, type DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Actor } from "@estoc/people";
import { joinedBatch } from "@estoc/store";
import { type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/task";
import { cardSchema } from "./card.ts";
import { writtenCards } from "./written-cards.ts";

export class MakeCardTask implements Task<Signature> {
  readonly #actor: Actor;
  readonly #name: string;
  readonly #mailbox: Link<DataObject<MailboxData>>;

  constructor(actor: Actor, name: string, mailbox: Link<DataObject<MailboxData>>) {
    this.#actor = actor;
    this.#name = name;
    this.#mailbox = mailbox;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Signature>> {
    // why: a mailbox that the cards of two identities name tells whoever holds both cards that one store
    // receives for the two.
    const { identifier } = this.#actor;
    for (const { data } of await reading.snapshot.rowsOf(
      writtenCards.rowsWhere("mailbox", new LinkValue(this.#mailbox)),
    ))
      if (data.identifier.link !== identifier)
        throw new Error(
          `${this.#mailbox} is named by a card that the store made of ${data.identifier.link}, so not by one of ${identifier}`,
        );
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
