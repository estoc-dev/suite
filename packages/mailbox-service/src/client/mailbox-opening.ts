import { identityKit, type SignedIdentityObject } from "@estoc/identity";
import { type MailboxData, mailboxSchema } from "@estoc/mailbox";
import { type EncodedObject, type Link, readObject } from "@estoc/object";
import type { Reading } from "@estoc/store";
import { acknowledgementOpening } from "../acknowledgements.ts";
import { mailboxAcknowledgementSchema, mailboxRequestSchema } from "../schemas.ts";

const { signatures } = identityKit;

export interface MailboxOpening {
  readonly mailbox: Link<EncodedObject<MailboxData>>;
  readonly service: Link<unknown>;
  readonly opener: SignedIdentityObject;
  readonly request: Link<unknown>;
  readonly pickupId: Uint8Array;
}

/**
 * why: a store holds mailboxes that it did not open at a service, as those of others are, so one with
 * no record of its opening is answered with none rather than thrown.
 */
export async function openingOf(
  mailbox: Link<EncodedObject<MailboxData>>,
  reading: Reading,
): Promise<MailboxOpening | undefined> {
  const { key, transport } = (await readObject(reading, mailbox, mailboxSchema)).data;
  const link = await acknowledgementOpening(transport.link, reading);
  if (link === undefined) return undefined;
  // why: the signature is verified, and not held to the current identity version of the service: what
  // the store recorded as opened stays so, though a later version takes out the key that signed it.
  const { signedIdentity, object } = await signatures.read(link, reading);
  const { request, pickupId } = (await readObject(reading, object, mailboxAcknowledgementSchema)).data;
  const requestSignature = await signatures.read(request.link, reading);
  const { key: requestedKey } = (await readObject(reading, requestSignature.object, mailboxRequestSchema)).data;
  // why: the record at this transport is of the mailbox of another key, which leaves this one with none.
  if (requestedKey.length !== key.length || requestedKey.some((byte, at) => byte !== key[at])) return undefined;
  return {
    mailbox,
    service: signedIdentity.identity.identifier,
    opener: requestSignature.signedIdentity,
    request: request.link,
    pickupId,
  };
}
