import { type EncodedObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import { type CardData, cardSchema } from "./card.ts";
import type { ContactData } from "./contact.ts";
import { RecordCardTask } from "./record-card-task.ts";

export const recordCard = actionOver(
  schema("Record Card", { card: link<EncodedObject<CardData>>() }),
  schema("Recorded Card", { contact: link<EncodedObject<ContactData>>() }),
  async ({ card }, tasks) => {
    const contact = await tasks.run(new RecordCardTask(card.link));
    return { contact: new LinkValue(contact.link) };
  },
).taking("card", cardSchema);
