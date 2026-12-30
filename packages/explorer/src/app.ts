import { type App, listedAction, listOf, storeLists } from "@estoc/app";
import { fetchMailboxOffer, openInbox, receiveArrivals } from "@estoc/carrier";
import { createIdentity, generateKey, heldKeys } from "@estoc/keyring";
import { dispatchDelivery, heldMailboxKeys, type Options, recordedDispatches, send } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { identityVersions, peopleFunctions } from "@estoc/people";
import { arrivals, ascending } from "@estoc/query";
import { recordedIdentityVersions } from "./recorded-identity-versions.ts";
import { recordedSignatures } from "./recorded-signatures.ts";

const environment: Options = { transports: [httpTransport] };

/**
 * must: serve this app only to pages that are trusted, as a page has any of these actions performed on any
 * request: a closure that the store holds or that the page gives to `send` is delivered to a mailbox that the
 * store holds or that the page gives.
 */
export const explorerApp: App = {
  lists: [
    ...storeLists,
    listOf(heldKeys, "Held Keys", [ascending("key")]),
    listOf(identityVersions, "Identity Versions", [
      ascending("identifier"),
      ascending("at"),
      ascending("signedIdentity"),
    ]),
    listOf(heldMailboxKeys, "Held Mailbox Keys", [ascending("key")]),
    listOf(recordedDispatches, "Recorded Dispatches", [ascending("at"), ascending("dispatch")]),
    listOf(arrivals, "Arrivals", [ascending("object")]),
    listOf(recordedIdentityVersions, "Recorded Identity Versions", [
      ascending("identifier"),
      ascending("signedIdentity"),
    ]),
    listOf(recordedSignatures, "Recorded Signatures", [ascending("object"), ascending("signature")]),
  ],
  actions: [
    listedAction(generateKey),
    listedAction(createIdentity),
    listedAction(send),
    listedAction(fetchMailboxOffer),
    listedAction(openInbox),
  ],
  triggers: [receiveArrivals, dispatchDelivery(environment)],
  functions: peopleFunctions,
};
