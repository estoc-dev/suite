import { type App, listedAction, listOf, receiveBundleFile } from "@estoc/app";
import { fetchMailboxOffer, openInbox, receiveArrivals } from "@estoc/carrier";
import { contacts, givenCards, recordCard, sendMessage, writtenCards } from "@estoc/correspondence";
import { createIdentity, keyringServices, recordedSignedObjects, signObjectSchema } from "@estoc/keyring";
import type { Options } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { peopleServices } from "@estoc/people";
import { ascending } from "@estoc/query";
import { chatMessages } from "./chat-messages.ts";

const environment: Options = { transports: [httpTransport] };

export const contactsList = listOf(contacts, "Contacts", [ascending("name"), ascending("identity"), ascending("card")]);

export const writtenCardsList = listOf(writtenCards, "Written Cards", [
  ascending("name"),
  ascending("identity"),
  ascending("card"),
]);

export const givenCardsList = listOf(givenCards, "Given Cards", [ascending("at"), ascending("message")]);

export const chatMessagesList = listOf(chatMessages, "Chat Messages", [ascending("at"), ascending("message")]);

export const signedObjectsList = listOf(recordedSignedObjects, "Signed Objects", [ascending("request")]);

/**
 * must: serve this app only to pages that are trusted, as a page has any of these actions performed on any
 * request: `sendMessage` delivers the closure of a message that the store lists to a mailbox of the one it
 * is to. A page also writes any Sign Object, and the store signs any object as any Identity whose key it
 * records a Secret Key of.
 */
export const chatApp: App = {
  lists: [contactsList, writtenCardsList, givenCardsList, chatMessagesList, signedObjectsList],
  actions: [
    listedAction(createIdentity),
    listedAction(fetchMailboxOffer),
    listedAction(openInbox),
    listedAction(receiveBundleFile),
    listedAction(recordCard),
    listedAction(sendMessage.boundTo(environment)),
  ],
  triggers: [receiveArrivals],
  services: [...peopleServices, ...keyringServices],
  pageRootSchemas: [signObjectSchema],
};
