import { signatureSchema } from "@estoc/identity";
import { type DataObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import type { contactSchema } from "./contact.ts";
import { RecordCardTask } from "./record-card-task.ts";

/**
 * must: a card recorded here is a contact only where `contacts` has a row with its link under `card`,
 * so check there before using it as one.
 */
export const recordCard = actionOver(
  schema("Record Card", { card: link<DataObject<typeof signatureSchema>>() }),
  schema("Recorded Card", { contact: link<DataObject<typeof contactSchema>>() }),
  async ({ card }, tasks) => {
    const contact = await tasks.run(new RecordCardTask(card.link));
    return { contact: new LinkValue(contact.link) };
  },
).taking("card", signatureSchema);
