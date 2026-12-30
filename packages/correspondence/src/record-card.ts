import { signatureSchema } from "@estoc/identity";
import { DataObject, encodeObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver, writtenObjectsOf } from "@estoc/task";
import { contactSchema } from "./contact.ts";

/**
 * must: a card recorded here is a contact only where `contacts` has a row with its link under `card`,
 * so check there before using it as one.
 */
export const recordCard = actionOver(
  schema("Record Card", { card: link<DataObject<typeof signatureSchema>>() }),
  schema("Recorded Card", { contact: link<DataObject<typeof contactSchema>>() }),
  async (request, _, clock) => {
    const card = new DataObject(await request.readLinkedObject(request.data.card.link), signatureSchema);
    const contact = encodeObject(contactSchema, { card });
    return { result: { contact }, roots: [contact, ...writtenObjectsOf([contact], clock())] };
  },
).taking("card", signatureSchema);
