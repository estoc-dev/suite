import type { SignatureData } from "@estoc/identity";
import { blobsOf, type DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Task, TaskOutcome } from "@estoc/task";
import { type ContactData, contactSchema } from "./contact.ts";

export class RecordCardTask implements Task<DataObject<ContactData>> {
  readonly #card: Link<DataObject<SignatureData>>;

  constructor(card: Link<DataObject<SignatureData>>) {
    this.#card = card;
  }

  async outcomeAt(): Promise<TaskOutcome<DataObject<ContactData>>> {
    const contact = encodeObject(contactSchema, { card: new LinkValue(this.#card) });
    return { output: contact, batch: { statements: [contact.link], blobs: blobsOf(contact) } };
  }
}
