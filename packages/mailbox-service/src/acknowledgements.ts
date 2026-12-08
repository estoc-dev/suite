import {
  type FunctionName,
  indexOver,
  linkedBlob,
  memberObjectOf,
  NamedFunction,
  readGroupOfRows,
} from "@estoc/collection";
import { type EncodedObject, type Link, LinkValue, type Schema, type ValueMap } from "@estoc/object";
import { verifiedSignaturesOf } from "@estoc/people";
import { link, schema } from "@estoc/schema";
import { type Reading, recordedWrittenObjects } from "@estoc/task";
import { openedMailboxes } from "./opened-mailboxes.ts";
import { acknowledgementSchema } from "./schemas.ts";

const acknowledgementRowSchema = schema("Acknowledgement row", {
  acceptance: link(),
  acknowledgement: link(),
});

const acknowledgedAcceptanceSchema = schema("Acknowledged Acceptance", { acceptance: link() });

const signedAcknowledgements = verifiedSignaturesOf(
  acknowledgementSchema,
  recordedWrittenObjects.linksAt("object"),
).rowsJoinedAt(
  "object",
  linkedBlob.rowsTaking(acknowledgedAcceptanceSchema, {
    acceptance: memberObjectOf(acknowledgementSchema).field("acceptance"),
  }),
);

const signedAcknowledgement = memberObjectOf(signedAcknowledgements.rowSchema);

export const acknowledgements = signedAcknowledgements.rowsTaking(acknowledgementRowSchema, {
  acceptance: signedAcknowledgement.field("acceptance"),
  acknowledgement: signedAcknowledgement.field("signature"),
});

function leastAcknowledgementAmong<F extends { readonly acknowledgement: LinkValue<unknown> }>(
  name: FunctionName,
  label: string,
  rows: Schema<F>,
): NamedFunction<F> {
  return new NamedFunction(name, label, rows, async function* ({ link }, reader) {
    const group = await readGroupOfRows(reader, link, rows);
    yield group.rows
      .map(({ data }) => data)
      .reduce((least, row) => (row.acknowledgement.link < least.acknowledgement.link ? row : least));
  });
}

const leastAcknowledgementOfAcceptance = leastAcknowledgementAmong(
  "290dabc4-0804-403f-8d31-a0000b5b76fa",
  "least acknowledgement of an acceptance",
  acknowledgements.rowSchema,
);

const leastAcknowledgementOfTransport = leastAcknowledgementAmong(
  "6e19079c-040c-4e96-9ee4-c056fa589ba8",
  "least acknowledgement of a transport",
  openedMailboxes.rowSchema,
);

export const mailboxServiceFunctions: readonly NamedFunction<ValueMap>[] = [
  leastAcknowledgementOfAcceptance,
  leastAcknowledgementOfTransport,
];

const acknowledgementOfEachAcceptance = indexOver(
  acknowledgements.groupedBy("acceptance"),
  leastAcknowledgementOfAcceptance,
);

const acknowledgementOfEachTransport = indexOver(
  openedMailboxes.groupedBy("transport"),
  leastAcknowledgementOfTransport,
);

/**
 * why: requests of one acceptance at once can each sign an acknowledgement, and every service
 * sharing the store goes by the one of the least link, so they answer alike.
 */
export async function acknowledgementOfAcceptance(
  acceptance: Link<unknown>,
  reading: Reading,
): Promise<Link<unknown> | undefined> {
  const ofAcceptance = acknowledgementOfEachAcceptance.rowsWhere("acceptance", new LinkValue(acceptance));
  for await (const { data } of ofAcceptance.boundTo(reading.snapshot)) return data.acknowledgement.link;
  return undefined;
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
  const ofTransport = acknowledgementOfEachTransport.rowsWhere("transport", new LinkValue(transport));
  for await (const { data } of ofTransport.boundTo(reading.snapshot)) return data.acknowledgement.link;
  return undefined;
}
