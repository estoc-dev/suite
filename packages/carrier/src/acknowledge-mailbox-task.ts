import { decodeMailboxPublicKey } from "@estoc/mailbox";
import { blobsOf, type DataObject, encodeObject, LinkValue } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/task";
import { hex } from "@scure/base";
import type { Accounts } from "./accounts.ts";
import { Refusal } from "./answer.ts";
import type { Mailboxes, OpenMailbox } from "./mailboxes.ts";
import type { Notary } from "./notary.ts";
import type { ReceivedRequest } from "./received-request.ts";
import { type MailboxOfferData, mailboxAcknowledgementSchema, mailboxRequestSchema } from "./schemas.ts";

type AcknowledgedMailbox = { readonly mailbox: OpenMailbox; readonly isOpen: boolean };

const newId = () => hex.encode(crypto.getRandomValues(new Uint8Array(16)));

export class AcknowledgeMailboxTask implements Task<AcknowledgedMailbox> {
  readonly #notary: Notary;
  readonly #accounts: Pick<Accounts, "has">;
  readonly #mailboxes: Pick<Mailboxes, "mailboxOpenedBy">;
  readonly #receivedRequest: ReceivedRequest;
  readonly #offer: DataObject<MailboxOfferData>;

  constructor(
    notary: Notary,
    accounts: Pick<Accounts, "has">,
    mailboxes: Pick<Mailboxes, "mailboxOpenedBy">,
    receivedRequest: ReceivedRequest,
    offer: DataObject<MailboxOfferData>,
  ) {
    this.#notary = notary;
    this.#accounts = accounts;
    this.#mailboxes = mailboxes;
    this.#receivedRequest = receivedRequest;
    this.#offer = offer;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<AcknowledgedMailbox>> {
    const { signature, object } = await this.#receivedRequest.signedObjectHonoredIn(reading, mailboxRequestSchema);
    if (object.data.offer.link !== this.#offer.link)
      throw new Refusal(400, `the request asks for ${object.data.offer.link}, not the offer`);
    // why: the key is read here, though only a pickup seals to it, so that no mailbox is acknowledged where
    // no one can pick up.
    await decodeMailboxPublicKey(object.data.key).catch(() => {
      throw new Refusal(400, "the request names no X25519 public key of 32 bytes");
    });
    const { identifier } = signature.signedIdentity.identity;
    if (!(await this.#accounts.has(identifier))) throw new Refusal(403, `${identifier} has no account here`);
    const openMailbox = await this.#mailboxes.mailboxOpenedBy(signature.link);
    if (openMailbox !== undefined) return { output: { mailbox: openMailbox, isOpen: true } };
    const [sendId, pickupId] = [newId(), newId()];
    const acknowledgementObject = encodeObject(mailboxAcknowledgementSchema, {
      request: new LinkValue(signature.link),
      at: reading.at,
      sendId: hex.decode(sendId),
      pickupId: hex.decode(pickupId),
    });
    const { output: acknowledgement, batch } = await this.#notary
      .signTask(acknowledgementObject, [...signature.blobs, ...blobsOf(object)])
      .outcomeAt(reading);
    const { identity: _, ...terms } = this.#offer.data;
    const mailbox = {
      request: signature.link,
      acknowledgement: acknowledgement.link,
      key: object.data.key,
      sendId,
      pickupId,
      terms,
    };
    return { output: { mailbox, isOpen: false }, batch };
  }
}
