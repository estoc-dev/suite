import { type SignatureData, signatureSchema } from "@estoc/identity";
import { type EncodedObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import type { ContactData } from "./contact.ts";
import { RecordCardTask } from "./record-card-task.ts";

/**
 * must: a card recorded here is a contact only where `contacts` has a row with its link under `card`,
 * so check there before using it as one.
 */
export const recordCard = actionOver(
  schema("Record Card", { card: link<EncodedObject<SignatureData>>() }),
  schema("Recorded Card", { contact: link<EncodedObject<ContactData>>() }),
  async ({ card }, tasks) => {
    const contact = await tasks.run(new RecordCardTask(card.link));
    return { contact: new LinkValue(contact.link) };
  },
).taking("card", signatureSchema);
