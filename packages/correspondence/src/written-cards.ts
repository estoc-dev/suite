import type { identitySchema, signatureSchema } from "@estoc/identity";
import { recordedSignedObjects } from "@estoc/keyring";
import type { mailboxSchema } from "@estoc/mailbox";
import type { DataObject, DataOf } from "@estoc/object";
import { link, schema, string, unixMilliseconds } from "@estoc/schema";
import { signedCardsAmong } from "./signed-cards.ts";

const writtenCardSchema = schema("Written Card", {
  identity: link<DataObject<typeof identitySchema>>(),
  card: link<DataObject<typeof signatureSchema>>(),
  name: string(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
});

export type WrittenCardData = DataOf<typeof writtenCardSchema>;

const signedCards = signedCardsAmong(recordedSignedObjects.blobsLinkedAt("signature"));

export const writtenCards = signedCards.rowsTaking(writtenCardSchema, (taking) => [
  taking.field("identity", "identity"),
  taking.field("card", "signature"),
  taking.field("name", "name"),
  taking.field("mailbox", "mailbox"),
  taking.field("at", "at"),
]);
