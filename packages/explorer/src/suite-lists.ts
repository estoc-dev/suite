import { heldKeys } from "@estoc/keyring";
import { heldMailboxKeys, mailboxGrants, signedIdentityArrivals } from "@estoc/mailbox";
import {
  acknowledgements,
  locations,
  openedMailboxes,
  recordedIdentityVersions,
  recordedSignatures,
} from "@estoc/mailbox-service";
import { identityVersions } from "@estoc/people";
import { listOfRows } from "./list.ts";

export const suiteLists = [
  listOfRows(heldKeys, "Held Keys", ["key"]),
  listOfRows(identityVersions, "Identity Versions", ["identifier", "at", "signedIdentity"]),
  listOfRows(heldMailboxKeys, "Held Mailbox Keys", ["key"]),
  listOfRows(mailboxGrants, "Mailbox Grants", ["from", "to", "at", "signature"]),
  listOfRows(signedIdentityArrivals, "Earliest Arrivals of Roots and Signed Identities", ["object"]),
  listOfRows(locations, "Locations", ["identifier", "at", "service"]),
  listOfRows(acknowledgements, "Acknowledgements", ["acceptance", "acknowledgement"]),
  listOfRows(openedMailboxes, "Opened Mailboxes", ["transport", "acknowledgement"]),
  listOfRows(recordedIdentityVersions, "Recorded Identity Versions", ["identifier", "signedIdentity"]),
  listOfRows(recordedSignatures, "Recorded Signatures", ["object", "signature"]),
];
