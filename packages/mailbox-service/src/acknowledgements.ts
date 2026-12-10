import { ascending, heldBlobs, type UniformCollection } from "@estoc/collection";
import { type EncodedObject, type Link, LinkValue, type ValueMap } from "@estoc/object";
import { verifiedSignaturesOf } from "@estoc/people";
import { link, schema } from "@estoc/schema";
import { type Reading, recordedWrittenObjects } from "@estoc/task";
import { openedMailboxes } from "./opened-mailboxes.ts";
import { acknowledgementSchema } from "./schemas.ts";

const acknowledgementRowSchema = schema("Acknowledgement row", {
  acceptance: link(),
  acknowledgement: link(),
});

const signedAcknowledgements = verifiedSignaturesOf(
  acknowledgementSchema,
  recordedWrittenObjects.linksAt("object"),
).rowsJoinedAt("object", heldBlobs.rowsOf(acknowledgementSchema));

export const acknowledgements = signedAcknowledgements
  .rowsTaking(acknowledgementRowSchema)
  .fieldAt("acceptance", "right", "acceptance")
  .fieldAt("acknowledgement", "left", "signature")
  .rows();

async function leastAcknowledgementAmong<F extends ValueMap & { readonly acknowledgement: LinkValue<unknown> }>(
  rows: UniformCollection<F>,
  reading: Reading,
): Promise<Link<unknown> | undefined> {
  const [least] = await reading.snapshot.rowsInOrderOf(
    rows.orderedBy(ascending("acknowledgement")).rowsWithin("index", 0, 1),
  );
  return least?.data.acknowledgement.link;
}

/**
 * why: requests of one acceptance at once can each sign an acknowledgement, and every service
 * sharing the store goes by the one of the least link, so they answer alike.
 */
export async function acknowledgementOfAcceptance(
  acceptance: Link<unknown>,
  reading: Reading,
): Promise<Link<unknown> | undefined> {
  return leastAcknowledgementAmong(acknowledgements.rowsWhere("acceptance", new LinkValue(acceptance)), reading);
}

/**
 * why: an acknowledgement that the store came to hold another way, such as at a mailbox, opens
 * none: a key that a later identity version of whoever holds the account takes out still signs
 * requests by the identity version before, so the signature does not tell a request sent while the
 * key was listed from one sent after.
 */
export async function acknowledgementOpening(
  transport: Link<EncodedObject>,
  reading: Reading,
): Promise<Link<unknown> | undefined> {
  return leastAcknowledgementAmong(openedMailboxes.rowsWhere("transport", new LinkValue(transport)), reading);
}
