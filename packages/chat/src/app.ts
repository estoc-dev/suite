import { type App, listedAction, listOf, receiveBundleFile } from "@estoc/app";
import { fetchMailboxOffer, openInbox, receiveArrivals } from "@estoc/carrier";
import { contacts, givenCards, makeCard, recordCard, writeMessage, writtenCards } from "@estoc/correspondence";
import { createIdentity } from "@estoc/keyring";
import { dispatchDelivery, type Options } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { peopleFunctions } from "@estoc/people";
import { ascending } from "@estoc/query";
import { chatMessages } from "./chat-messages.ts";
import { writeTextMessage } from "./write-text-message.ts";

const environment: Options = { transports: [httpTransport] };

export const contactsList = listOf(contacts, "Contacts", [
  ascending("name"),
  ascending("identifier"),
  ascending("card"),
]);

export const writtenCardsList = listOf(writtenCards, "Written Cards", [
  ascending("name"),
  ascending("identifier"),
  ascending("card"),
]);

export const givenCardsList = listOf(givenCards, "Given Cards", [ascending("at"), ascending("message")]);

export const chatMessagesList = listOf(chatMessages, "Chat Messages", [ascending("at"), ascending("message")]);

/**
 * must: serve this app only to pages that are trusted, as a page has any of these actions performed on any
 * request: the actions that take an `actor` sign as a Signed Identity that the store holds, where the store
 * records a Secret Key of the root or of an agent of its current version, and the closure of a message that
 * one of them writes is delivered to the mailbox of the latest card of the one it is to.
 */
export const chatApp: App = {
  lists: [contactsList, writtenCardsList, givenCardsList, chatMessagesList],
  actions: [
    listedAction(createIdentity),
    listedAction(fetchMailboxOffer),
    listedAction(openInbox),
    listedAction(makeCard),
    listedAction(receiveBundleFile),
    listedAction(recordCard),
    listedAction(writeMessage),
    listedAction(writeTextMessage),
  ],
  triggers: [receiveArrivals, dispatchDelivery(environment)],
  functions: peopleFunctions,
};
