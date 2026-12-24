import type { DataOf } from "@estoc/object";
import { integer, schema, string } from "@estoc/schema";

export const originSchema = schema("Origin", { origin: string() });

export const mailboxOfferSchema = schema("Mailbox offer", {
  origin: string(),
  retentionMilliseconds: integer(),
  quotaBytes: integer(),
  messageLimitBytes: integer(),
});

export type MailboxOfferData = DataOf<typeof mailboxOfferSchema>;

export type MailboxTerms = Omit<MailboxOfferData, "origin">;
