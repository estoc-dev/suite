import { identityKit, type Signature, type SignedIdentityObject } from "@estoc/identity";
import { type EncodedObject, encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import { identityVersionsOver, signaturesHonoredAsOfArrivalAmong, verifiedSignaturesOf } from "@estoc/people";
import { link, schema, type UnixMilliseconds, unixMilliseconds } from "@estoc/schema";
import { heldBlobs, linkedBlob, memberObjectOf, type Reading } from "@estoc/store";
import { type MailboxData, type MailboxGrantData, mailboxGrantSchema } from "./schema.ts";
import { signedIdentityArrivals } from "./signed-identity-arrivals.ts";

const { signatures, signedIdentities } = identityKit;

/**
 * why: the row keeps `signature` beside `at`, since two grants of a series at one `at` are told
 * apart by the links of their signatures, as two identity versions are.
 */
const mailboxGrantRowSchema = schema("Mailbox Grant Row", {
  from: link(),
  to: link(),
  at: unixMilliseconds(),
  signature: link(),
});

const grantSignatures = signaturesHonoredAsOfArrivalAmong(
  verifiedSignaturesOf(mailboxGrantSchema, heldBlobs),
  signedIdentityArrivals,
);
const grantSignature = memberObjectOf(grantSignatures.rowSchema);
const grant = memberObjectOf(mailboxGrantSchema);

const signedGrantSchema = schema("Signed Mailbox Grant", { from: link(), signature: link(), grant: link() });
const grantRecipientSchema = schema("Mailbox Grant Recipient", { grantedAt: unixMilliseconds(), grantee: link() });

// why: the fields are named apart from those of an identity version, which the rows are joined to.
const grantsToIdentityVersions = grantSignatures
  .rowsTaking(signedGrantSchema, {
    from: grantSignature.field("identifier"),
    signature: grantSignature.field("signature"),
    grant: grantSignature.field("object"),
  })
  .rowsJoinedAt(
    "grant",
    linkedBlob.rowsTaking(grantRecipientSchema, { grantedAt: grant.field("at"), grantee: grant.field("to") }),
  )
  .rowsJoinedAt("grantee", identityVersionsOver(linkedBlob));

const grantToIdentityVersion = memberObjectOf(grantsToIdentityVersions.rowSchema);

export const mailboxGrants = grantsToIdentityVersions.rowsTaking(mailboxGrantRowSchema, {
  from: grantToIdentityVersion.field("from"),
  to: grantToIdentityVersion.field("identifier"),
  at: grantToIdentityVersion.field("grantedAt"),
  signature: grantToIdentityVersion.field("signature"),
});

export interface MailboxGrant {
  readonly object: EncodedObject<MailboxGrantData>;
  readonly signature: Signature;
  readonly to: SignedIdentityObject;
}

export function mailboxGrantTo(
  to: SignedIdentityObject,
  mailboxes: readonly Link<EncodedObject<MailboxData>>[],
  signerClockAt: UnixMilliseconds,
): EncodedObject<MailboxGrantData> {
  return encodeObject(mailboxGrantSchema, {
    to: new LinkValue(to.link),
    mailboxes: mailboxes.map((mailbox) => new LinkValue(mailbox)),
    at: signerClockAt,
  });
}

export async function* mailboxGrantsFrom(
  from: Link<unknown>,
  to: Link<unknown>,
  reading: Reading,
): AsyncIterable<MailboxGrant> {
  const series = mailboxGrants.rowsWhere("from", new LinkValue(from)).rowsWhere("to", new LinkValue(to));
  for await (const { data } of series.boundTo(reading.snapshot).orderedBy("at", "signature")) {
    const signature = await signatures.read(data.signature.link, reading);
    const object = await readObject(reading, signature.object, mailboxGrantSchema);
    yield { object, signature, to: await signedIdentities.read(object.data.to.link, reading) };
  }
}

export async function latestMailboxGrantFrom(
  from: Link<unknown>,
  to: Link<unknown>,
  reading: Reading,
): Promise<MailboxGrant | undefined> {
  let latest: MailboxGrant | undefined;
  for await (const each of mailboxGrantsFrom(from, to, reading)) latest = each;
  return latest;
}
