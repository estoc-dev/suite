import { type App, listedAction, listOf, storeLists } from "@estoc/app";
import { fetchMailboxOffer, openInbox, receiveArrivals } from "@estoc/carrier";
import { createIdentity, generateKey, heldKeys } from "@estoc/keyring";
import { heldMailboxKeys, type Options, recordedOutbounds, send } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { identityVersions, peopleFunctions } from "@estoc/people";
import { ascending } from "@estoc/query";
import { earliestArrivals } from "@estoc/task";
import { recordedIdentityVersions } from "./recorded-identity-versions.ts";
import { recordedSignatures } from "./recorded-signatures.ts";

const environment: Options = { transports: [httpTransport] };

/**
 * must: serve this app only to pages that are trusted, as a page has any of these actions performed on any
 * request: `send` delivers closures that the store holds.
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
    listOf(recordedOutbounds, "Recorded Outbounds", [ascending("at"), ascending("bundle"), ascending("mailbox")]),
    listOf(earliestArrivals, "Earliest Arrivals", [ascending("object")]),
    listOf(recordedIdentityVersions, "Recorded Identity Versions", [
      ascending("identifier"),
      ascending("signedIdentity"),
    ]),
    listOf(recordedSignatures, "Recorded Signatures", [ascending("object"), ascending("signature")]),
  ],
  actions: [
    listedAction(generateKey, environment),
    listedAction(createIdentity, environment),
    listedAction(send, environment),
    listedAction(fetchMailboxOffer, environment),
    listedAction(openInbox, environment),
  ],
  triggers: [receiveArrivals],
  functions: peopleFunctions,
};
