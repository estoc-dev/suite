import { type SignatureData, signatureSchema } from "@estoc/identity";
import { type EncodedObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import type { ContactData } from "./contact.ts";
import { RecordCardTask } from "./record-card-task.ts";

/**
 * must: this records a Signature whatever it signs and whether or not it is honored. `contacts` lists
 * the ones that sign a Card and are honored, so check there that a card recorded here is a contact.
 */
export const recordCard = actionOver(
  schema("Record Card", { card: link<EncodedObject<SignatureData>>() }),
  schema("Recorded Card", { contact: link<EncodedObject<ContactData>>() }),
  async ({ card }, tasks) => {
    const contact = await tasks.run(new RecordCardTask(card.link));
    return { contact: new LinkValue(contact.link) };
  },
).taking("card", signatureSchema);
