import type { SignatureData } from "@estoc/identity";
import type { TypedObject } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";

export const contactSchema = schema("Contact", { card: link<TypedObject<SignatureData>>() });

export type ContactData = DataOf<typeof contactSchema>;
