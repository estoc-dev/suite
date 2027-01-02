import type { signatureSchema } from "@estoc/identity";
import type { DataObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";

/**
 * must: a card that a Contact names is a contact only where `contacts` has a row with its link under `card`,
 * so check there before using it as one.
 */
export const contactSchema = schema("Contact", { card: link<DataObject<typeof signatureSchema>>() });
