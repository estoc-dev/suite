import { type App, listedAction, listOf, storeLists } from "@estoc/app";
import { generateKey, heldKeys } from "@estoc/keyring";
import {
  grant,
  heldMailboxKeys,
  mailboxGrants,
  type Options,
  receive,
  send,
  sendTo,
  signedIdentityArrivals,
} from "@estoc/mailbox";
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
import { arrivalFunctions } from "@estoc/store";

const environment: Options = { transports: [httpTransport] };

/**
 * must: a page has any of these actions performed on any request, so it signs and sends as any Signed
 * Identity that the store holds, where the store records a Secret Key of the root or of an agent of
 * its current version.
 */
export const explorerApp: App = {
  lists: [
    ...storeLists,
    listOf(heldKeys, "Held Keys", ["key"]),
    listOf(identityVersions, "Identity Versions", ["identifier", "at", "signedIdentity"]),
    listOf(heldMailboxKeys, "Held Mailbox Keys", ["key"]),
    listOf(mailboxGrants, "Mailbox Grants", ["from", "to", "at", "signature"]),
    listOf(signedIdentityArrivals, "Earliest Arrivals of Roots and Signed Identities", ["object"]),
    listOf(locations, "Locations", ["identifier", "at", "service"]),
    listOf(acknowledgements, "Acknowledgements", ["acceptance", "acknowledgement"]),
    listOf(openedMailboxes, "Opened Mailboxes", ["transport", "acknowledgement"]),
    listOf(recordedIdentityVersions, "Recorded Identity Versions", ["identifier", "signedIdentity"]),
    listOf(recordedSignatures, "Recorded Signatures", ["object", "signature"]),
  ],
  actions: [
    listedAction(generateKey, environment),
    listedAction(send, environment),
    listedAction(grant, environment),
    listedAction(sendTo, environment),
    listedAction(fetchService, environment),
    listedAction(acceptAccountOffer, environment),
    listedAction(openInbox, environment),
    listedAction(receive, environment),
  ],
  triggers: [receiveArrivals],
  functions: [...arrivalFunctions, ...peopleFunctions, ...mailboxServiceFunctions],
};
