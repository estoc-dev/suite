import { type App, listedAction, listOf, receiveBundleFile } from "@estoc/app";
import { fetchMailboxOffer, openInbox, receiveArrivals } from "@estoc/carrier";
import { contacts, givenCards, messageDeliveries, recordCard, writtenCards } from "@estoc/correspondence";
import { createIdentity, keyringServices, recordedSignedObjects, signObjectSchema } from "@estoc/keyring";
import { deliverBundleSchema, deliveryService } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { peopleServices } from "@estoc/people";
import { ascending } from "@estoc/query";
import { chatMessages } from "./chat-messages.ts";

export const contactsList = listOf(contacts, "Contacts", [ascending("name"), ascending("identity"), ascending("card")]);

export const writtenCardsList = listOf(writtenCards, "Written Cards", [
  ascending("name"),
  ascending("identity"),
  ascending("card"),
]);

export const givenCardsList = listOf(givenCards, "Given Cards", [ascending("at"), ascending("message")]);

export const chatMessagesList = listOf(chatMessages, "Chat Messages", [ascending("at"), ascending("message")]);

export const messageDeliveriesList = listOf(messageDeliveries, "Message Deliveries", [ascending("message")]);

export const signedObjectsList = listOf(recordedSignedObjects, "Signed Objects", [ascending("request")]);

/**
 * must: serve this app only to pages that are trusted, as a page has any of these actions performed on any
 * request. A page also writes any Sign Object, and the store signs any object as any Identity whose key it
 * records a Secret Key of, and any Deliver Bundle, and the closure of any object that the store holds or that
 * the page gives is delivered to any mailbox.
 */
export const chatApp: App = {
  lists: [contactsList, writtenCardsList, givenCardsList, chatMessagesList, messageDeliveriesList, signedObjectsList],
  actions: [
    listedAction(createIdentity),
    listedAction(fetchMailboxOffer),
    listedAction(openInbox),
    listedAction(receiveBundleFile),
    listedAction(recordCard),
  ],
  triggers: [receiveArrivals],
  services: [...peopleServices, ...keyringServices, deliveryService({ transports: [httpTransport] })],
  pageRootSchemas: [signObjectSchema, deliverBundleSchema],
};
