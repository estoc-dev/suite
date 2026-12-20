import { signatureSchema } from "@estoc/identity";
import { type DataObject, encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/task";
import { contactSchema } from "./contact.ts";

export class RecordCardTask implements Task<DataObject<typeof contactSchema>> {
  readonly #card: Link<DataObject<typeof signatureSchema>>;

  constructor(card: Link<DataObject<typeof signatureSchema>>) {
    this.#card = card;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<DataObject<typeof contactSchema>>> {
    const card = await readObject(reading, this.#card, signatureSchema);
    const contact = encodeObject(contactSchema, { card: new LinkValue(card) });
    return { output: contact, batch: { statements: [contact] } };
  }
}
