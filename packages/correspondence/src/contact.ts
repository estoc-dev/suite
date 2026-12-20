import type { signatureSchema } from "@estoc/identity";
import type { DataObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";

export const contactSchema = schema("Contact", { card: link<DataObject<typeof signatureSchema>>() });
