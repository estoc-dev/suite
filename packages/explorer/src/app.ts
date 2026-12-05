import { type App, listedAction, listOf, storeLists } from "@estoc/app";
import { createIdentity, generateKey, heldKeys } from "@estoc/keyring";
import { heldMailboxKeys, type Options, recordedOutbounds, send } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import {
  acceptAccountOffer,
  acknowledgements,
  fetchService,
  locations,
  mailboxServiceFunctions,
  openedMailboxes,
  openInbox,
  receiveArrivals,
  recordedIdentityVersions,
  recordedSignatures,
} from "@estoc/mailbox-service";
import { identityVersions, peopleFunctions } from "@estoc/people";
import { arrivalFunctions, earliestArrivals } from "@estoc/store";

const environment: Options = { transports: [httpTransport] };

/**
 * must: serve this app only to pages that are trusted, as a page has any of these actions performed on any
 * request: `send` delivers closures that the store holds, and the actions of the service sign as a Signed
 * Identity that the store holds, where the store records a Secret Key of the root or of an agent of its
 * current version.
 */
export const explorerApp: App = {
  lists: [
    ...storeLists,
    listOf(heldKeys, "Held Keys", ["key"]),
    listOf(identityVersions, "Identity Versions", ["identifier", "at", "signedIdentity"]),
    listOf(heldMailboxKeys, "Held Mailbox Keys", ["key"]),
    listOf(recordedOutbounds, "Recorded Outbounds", ["at", "bundle", "mailbox"]),
    listOf(earliestArrivals, "Earliest Arrivals", ["object"]),
    listOf(locations, "Locations", ["identifier", "at", "service"]),
    listOf(acknowledgements, "Acknowledgements", ["acceptance", "acknowledgement"]),
    listOf(openedMailboxes, "Opened Mailboxes", ["transport", "acknowledgement"]),
    listOf(recordedIdentityVersions, "Recorded Identity Versions", ["identifier", "signedIdentity"]),
    listOf(recordedSignatures, "Recorded Signatures", ["object", "signature"]),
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
  functions: [...arrivalFunctions, ...peopleFunctions, ...mailboxServiceFunctions],
};
