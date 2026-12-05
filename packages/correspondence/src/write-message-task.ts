import type { Signature, SignatureData } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import { blobsOf, type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Actor } from "@estoc/people";
import { type Batch, joinedBatch, type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/store";
import { contacts } from "./contacts.ts";
import { messageSchema } from "./message.ts";

export interface WrittenMessage {
  readonly message: Signature;
  readonly mailbox: Link<EncodedObject<MailboxData>>;
}

export class WriteMessageTask implements Task<WrittenMessage> {
  readonly #actor: Actor;
  readonly #card: Link<EncodedObject<SignatureData>>;
  readonly #body: Link<unknown>;

  constructor(actor: Actor, card: Link<EncodedObject<SignatureData>>, body: Link<unknown>) {
    this.#actor = actor;
    this.#card = card;
    this.#body = body;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<WrittenMessage> & { readonly batch: Batch }> {
    // why: the contact is read by the reading the message is signed at, so whom the message is to and
    // where it is to be sent are of one state of the store.
    const { identifier, mailbox } = await this.#contactAt(reading);
    const message = encodeObject(messageSchema, { to: identifier, body: new LinkValue(this.#body), at: reading.at });
    const signature = await this.#actor.sign(message, reading);
    return {
      output: { message: signature, mailbox: mailbox.link },
      batch: joinedBatch(
        { roots: [signature.link], blobs: [...signature.blobs, ...blobsOf(message)] },
        writtenObjectsOf([signature.link], reading.at),
      ),
    };
  }

  async #contactAt(reading: Reading) {
    const rows = contacts.rowsWhere("card", new LinkValue(this.#card)).boundTo(reading.snapshot);
    for await (const { data } of rows) return data;
    throw new Error(`${this.#card} is the card of no contact of the store`);
  }
}
