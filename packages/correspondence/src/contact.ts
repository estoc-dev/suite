import type { EncodedObject } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import type { CardData } from "./card.ts";

export const contactSchema = schema("Contact", { card: link<EncodedObject<CardData>>() });

export type ContactData = DataOf<typeof contactSchema>;
