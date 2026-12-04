import type { SignatureData } from "@estoc/identity";
import { blobsOf, type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Task, TaskOutcome } from "@estoc/store";
import { type ContactData, contactSchema } from "./contact.ts";

export class RecordCardTask implements Task<EncodedObject<ContactData>> {
  readonly #card: Link<EncodedObject<SignatureData>>;

  constructor(card: Link<EncodedObject<SignatureData>>) {
    this.#card = card;
  }

  async outcomeAt(): Promise<TaskOutcome<EncodedObject<ContactData>>> {
    const contact = encodeObject(contactSchema, { card: new LinkValue(this.#card) });
    return { output: contact, batch: { statements: [contact.link], blobs: blobsOf(contact) } };
  }
}
