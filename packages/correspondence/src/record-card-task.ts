import type { signatureSchema } from "@estoc/identity";
import { blobsOf, type DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Task, TaskOutcome } from "@estoc/task";
import { contactSchema } from "./contact.ts";

export class RecordCardTask implements Task<DataObject<typeof contactSchema>> {
  readonly #card: Link<DataObject<typeof signatureSchema>>;

  constructor(card: Link<DataObject<typeof signatureSchema>>) {
    this.#card = card;
  }

  async outcomeAt(): Promise<TaskOutcome<DataObject<typeof contactSchema>>> {
    const contact = encodeObject(contactSchema, { card: new LinkValue(this.#card) });
    return { output: contact, batch: { statements: [contact.link], blobs: blobsOf(contact) } };
  }
}
