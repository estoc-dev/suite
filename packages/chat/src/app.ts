import { type App, listedAction, listOf, receiveBundleFile } from "@estoc/app";
import {
  contacts,
  correspondenceFunctions,
  givenCards,
  makeCard,
  recordCard,
  sendMessage,
  writeMessage,
  writtenCards,
} from "@estoc/correspondence";
import { createIdentity } from "@estoc/keyring";
import type { Options } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import {
  acceptAccountOffer,
  fetchService,
  mailboxServiceFunctions,
  openInbox,
  receiveArrivals,
} from "@estoc/mailbox-service";
import { peopleFunctions } from "@estoc/people";
import { arrivalFunctions } from "@estoc/store";
import { chatMessages } from "./chat-messages.ts";
import { writeTextMessage } from "./write-text-message.ts";

const environment: Options = { transports: [httpTransport] };

export const contactsList = listOf(contacts, "Contacts", ["name", "identifier", "card"]);

export const writtenCardsList = listOf(writtenCards, "Written Cards", ["name", "identifier", "card"]);

export const givenCardsList = listOf(givenCards, "Given Cards", ["at", "message"]);

export const chatMessagesList = listOf(chatMessages, "Chat Messages", ["at", "message"]);

/**
 * must: serve this app only to pages that are trusted, as a page has any of these actions performed on any
 * request: `sendMessage` delivers the closure of a message that the store lists to a mailbox of the one it
 * is to, and the actions that take an `actor` sign as a Signed Identity that the store holds, where the
 * store records a Secret Key of the root or of an agent of its current version.
 */
export const chatApp: App = {
  lists: [contactsList, writtenCardsList, givenCardsList, chatMessagesList],
  actions: [
    listedAction(createIdentity),
    listedAction(fetchService),
    listedAction(acceptAccountOffer),
    listedAction(openInbox),
    listedAction(makeCard),
    listedAction(receiveBundleFile),
    listedAction(recordCard),
    listedAction(writeMessage),
    listedAction(writeTextMessage),
    listedAction(sendMessage, environment),
  ],
  triggers: [receiveArrivals],
  functions: [...arrivalFunctions, ...peopleFunctions, ...mailboxServiceFunctions, ...correspondenceFunctions],
};
