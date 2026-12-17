import { type App, listedAction, listOf, storeLists } from "@estoc/app";
import {
  acceptAccountOffer,
  acknowledgements,
  fetchService,
  locations,
  openedMailboxes,
  openInbox,
  receiveArrivals,
  recordedIdentityVersions,
  recordedSignatures,
} from "@estoc/carrier";
import { createIdentity, generateKey, heldKeys } from "@estoc/keyring";
import { heldMailboxKeys, type Options, recordedOutbounds, send } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { identityVersions, peopleFunctions } from "@estoc/people";
import { ascending } from "@estoc/query";
import { earliestArrivals } from "@estoc/task";

const environment: Options = { transports: [httpTransport] };

/**
 * must: serve this app only to pages that are trusted, as a page has any of these actions performed on any
 * request: `send` delivers closures that the store holds, and `acceptAccountOffer` and `openInbox` sign as a Signed
 * Identity that the store holds, where the store records a Secret Key of the root or of an agent of its
 * current version.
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
    listOf(locations, "Locations", [ascending("identifier"), ascending("at"), ascending("service")]),
    listOf(acknowledgements, "Acknowledgements", [ascending("acceptance"), ascending("acknowledgement")]),
    listOf(openedMailboxes, "Opened Mailboxes", [ascending("transport"), ascending("acknowledgement")]),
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
    listedAction(fetchService, environment),
    listedAction(acceptAccountOffer, environment),
    listedAction(openInbox, environment),
  ],
  triggers: [receiveArrivals],
  functions: peopleFunctions,
};
