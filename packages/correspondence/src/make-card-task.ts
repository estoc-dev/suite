import type { SignedIdentityData } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import { blobsOf, type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Task, TaskOutcome } from "@estoc/store";
import { type CardData, cardSchema } from "./card.ts";

export class MakeCardTask implements Task<EncodedObject<CardData>> {
  readonly #signedIdentity: Link<EncodedObject<SignedIdentityData>>;
  readonly #mailbox: Link<EncodedObject<MailboxData>>;

  constructor(signedIdentity: Link<EncodedObject<SignedIdentityData>>, mailbox: Link<EncodedObject<MailboxData>>) {
    this.#signedIdentity = signedIdentity;
    this.#mailbox = mailbox;
  }

  async outcomeAt(): Promise<TaskOutcome<EncodedObject<CardData>>> {
    const card = encodeObject(cardSchema, {
      signedIdentity: new LinkValue(this.#signedIdentity),
      mailbox: new LinkValue(this.#mailbox),
    });
    return { output: card, batch: { roots: [card.link], blobs: blobsOf(card) } };
  }
}
