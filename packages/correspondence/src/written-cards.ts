import { type SignatureData, type SignedIdentityData, signatureSchema, signedIdentitySchema } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import type { EncodedObject } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { linkedBlob, memberObjectOf, recordedWrittenObjects } from "@estoc/store";
import { honoredCardsAmong } from "./honored-cards.ts";

const writtenCardSchema = schema("Written Card", {
  signedIdentity: link<EncodedObject<SignedIdentityData>>(),
  identifier: link(),
  card: link<EncodedObject<SignatureData>>(),
  name: string(),
  mailbox: link<EncodedObject<MailboxData>>(),
});

export type WrittenCardData = DataOf<typeof writtenCardSchema>;

const signature = memberObjectOf(signatureSchema);
const signedIdentity = memberObjectOf(signedIdentitySchema);

const honoredCardsOfSigners = honoredCardsAmong(recordedWrittenObjects.linksAt("object"))
  .rowsJoinedAt(
    "signature",
    linkedBlob.rowsTaking(schema("Signer Of Signature", { signer: link() }), {
      signer: signature.field("signedIdentity"),
    }),
  )
  .rowsJoinedAt(
    "signer",
    linkedBlob.rowsTaking(schema("Signing Identity", { signedIdentity: link<EncodedObject<SignedIdentityData>>() }), {
      signedIdentity: signedIdentity.link,
    }),
  );

const honoredCardOfSigner = memberObjectOf(honoredCardsOfSigners.rowSchema);

/**
 * - must: a row says that the store wrote the card and which version of the identity signed it, and
 *   not that the store still records a Secret Key that signs for the identity.
 * - must: the function table of a store that reads this index holds the `peopleFunctions` of
 *   `@estoc/people` and the `arrivalFunctions` of `@estoc/store`.
 */
export const writtenCards = honoredCardsOfSigners.rowsTaking(writtenCardSchema, {
  signedIdentity: honoredCardOfSigner.field("signedIdentity"),
  identifier: honoredCardOfSigner.field("identifier"),
  card: honoredCardOfSigner.field("signature"),
  name: honoredCardOfSigner.field("name"),
  mailbox: honoredCardOfSigner.field("mailbox"),
});
