import { bytes, type DataOf, schema } from "./fields.ts";

/**
 * must: anyone can write an object of this schema, and doing so only narrows where it goes: what sends
 * blobs to another party refuses it. A store keeps it like any blob and gives it to whatever reads the
 * store, so give a store, or a reading of it, only to code trusted with the bytes.
 */
export const secretSchema = schema("Secret", { bytes: bytes() });

export type SecretData = DataOf<typeof secretSchema>;
