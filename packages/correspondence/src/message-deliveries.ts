import type { identitySchema, signatureSchema } from "@estoc/identity";
import { recordedSignedObjects, type signObjectSchema } from "@estoc/keyring";
import {
  type deliveryOutcomeSchema,
  latestOutcomesOfBundles,
  type mailboxSchema,
  undeliveredRequests,
} from "@estoc/mailbox";
import type { DataObject, DataOf } from "@estoc/object";
import { descending, type RowQuery } from "@estoc/query";
import { boolean, link, optional, schema, string, unixMilliseconds } from "@estoc/schema";
import { contacts } from "./contacts.ts";
import { givenCards } from "./given-cards.ts";
import { messages } from "./messages.ts";

const writtenMessageSchema = schema("Written Message", {
  signRequest: link<DataObject<typeof signObjectSchema>>(),
  message: link<DataObject<typeof signatureSchema>>(),
  from: link<DataObject<typeof identitySchema>>(),
  to: link<DataObject<typeof identitySchema>>(),
});

const writtenMessages = messages
  .rowsJoinedWhere(recordedSignedObjects, (sides) => [sides.same("message", "signature")])
  .rowsTaking(writtenMessageSchema, (taking) => [
    taking.fieldAt("signRequest", "right", "request"),
    taking.fieldAt("message", "left", "message"),
    taking.fieldAt("from", "left", "from"),
    taking.fieldAt("to", "left", "to"),
  ]);

const cardOfReceiverSchema = schema("Card Of Receiver", {
  signRequest: link<DataObject<typeof signObjectSchema>>(),
  message: link<DataObject<typeof signatureSchema>>(),
  card: link<DataObject<typeof signatureSchema>>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
});

const recordedCardsOfReceivers = writtenMessages
  .rowsJoinedWhere(contacts, (sides) => [sides.same("to", "identity")])
  .rowsTaking(cardOfReceiverSchema, (taking) => [
    taking.fieldAt("signRequest", "left", "signRequest"),
    taking.fieldAt("message", "left", "message"),
    taking.fieldAt("card", "right", "card"),
    taking.fieldAt("mailbox", "right", "mailbox"),
    taking.fieldAt("at", "right", "at"),
  ]);

const givenCardsOfReceivers = writtenMessages
  .rowsJoinedWhere(givenCards, (sides) => [sides.same("to", "from"), sides.same("from", "to")])
  .rowsTaking(cardOfReceiverSchema, (taking) => [
    taking.fieldAt("signRequest", "left", "signRequest"),
    taking.fieldAt("message", "left", "message"),
    taking.fieldAt("card", "right", "card"),
    taking.fieldAt("mailbox", "right", "mailbox"),
    taking.fieldAt("at", "right", "at"),
  ]);

const latestCardsOfReceivers = recordedCardsOfReceivers
  .union(givenCardsOfReceivers)
  .groupedBy("message")
  .rowsOfEachGroup((cards) =>
    cards
      .orderedBy(descending("at"), descending("card"))
      .rowsWithin("index", 0, 1)
      .collectionLinkedAt("row", cards.memberType),
  );

const awaitedDeliverySchema = schema("Awaited Delivery", {
  signRequest: link<DataObject<typeof signObjectSchema>>(),
  message: link<DataObject<typeof signatureSchema>>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  awaitedBundle: optional(link()),
});

const messageDeliverySchema = schema("Message Delivery", {
  signRequest: link<DataObject<typeof signObjectSchema>>(),
  message: link<DataObject<typeof signatureSchema>>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  awaitedBundle: optional(link()),
  outcome: optional(link<DataObject<typeof deliveryOutcomeSchema>>()),
  isAccepted: optional(boolean()),
  problem: optional(string()),
});

export type MessageDeliveryData = DataOf<typeof messageDeliverySchema>;

/**
 * - why: `mailbox` is where the message is to be delivered next and not where it was last, as the card that the one it is
 *   to gave since says where to write from then on. A message to one who gave no card has no row.
 * - why: `awaitedBundle` is the bundle that a request with no outcome names, which is the message, and not the request, so
 *   a message is one row however many of them have none.
 */
export const messageDeliveries: RowQuery<typeof messageDeliverySchema> = latestCardsOfReceivers
  .rowsLeftJoinedWhere(undeliveredRequests, (sides) => [sides.same("message", "bundle")])
  .rowsTaking(awaitedDeliverySchema, (taking) => [
    taking.fieldAt("signRequest", "left", "signRequest"),
    taking.fieldAt("message", "left", "message"),
    taking.fieldAt("mailbox", "left", "mailbox"),
    taking.fieldAt("awaitedBundle", "right", "bundle"),
  ])
  .rowsLeftJoinedWhere(latestOutcomesOfBundles, (sides) => [sides.same("message", "bundle")])
  .rowsTaking(messageDeliverySchema, (taking) => [
    taking.fieldAt("signRequest", "left", "signRequest"),
    taking.fieldAt("message", "left", "message"),
    taking.fieldAt("mailbox", "left", "mailbox"),
    taking.fieldAt("awaitedBundle", "left", "awaitedBundle"),
    taking.fieldAt("outcome", "right", "outcome"),
    taking.fieldAt("isAccepted", "right", "isAccepted"),
    taking.fieldAt("problem", "right", "problem"),
  ]);
