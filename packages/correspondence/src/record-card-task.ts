import type { SignatureData } from "@estoc/identity";
import { blobsOf, encodeObject, type Link, LinkValue, type TypedObject } from "@estoc/object";
import type { Task, TaskOutcome } from "@estoc/task";
import { type ContactData, contactSchema } from "./contact.ts";

export class RecordCardTask implements Task<TypedObject<ContactData>> {
  readonly #card: Link<TypedObject<SignatureData>>;

  constructor(card: Link<TypedObject<SignatureData>>) {
    this.#card = card;
  }

  async outcomeAt(): Promise<TaskOutcome<TypedObject<ContactData>>> {
    const contact = encodeObject(contactSchema, { card: new LinkValue(this.#card) });
    return { output: contact, batch: { statements: [contact.link], blobs: blobsOf(contact) } };
  }
}
