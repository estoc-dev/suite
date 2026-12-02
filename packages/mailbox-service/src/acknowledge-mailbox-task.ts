import { type EncodedObject, encodeObject, LinkValue } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/store";
import { hex } from "@scure/base";
import type { Accounts } from "./accounts.ts";
import { answer } from "./answer.ts";
import type { Mailboxes, OpenMailbox } from "./mailboxes.ts";
import type { Notary } from "./notary.ts";
import type { ReceivedRequest } from "./received-request.ts";
import { type MailboxOfferData, mailboxAcknowledgementSchema, mailboxRequestSchema } from "./schemas.ts";

type AcknowledgedMailbox = { readonly mailbox: OpenMailbox; readonly isOpen: boolean };

const newId = () => hex.encode(crypto.getRandomValues(new Uint8Array(16)));

export class AcknowledgeMailboxTask implements Task<Response | AcknowledgedMailbox> {
  readonly #notary: Notary;
  readonly #accounts: Pick<Accounts, "has">;
  readonly #mailboxes: Pick<Mailboxes, "mailboxOpenedBy">;
  readonly #received: ReceivedRequest;
  readonly #offer: EncodedObject<MailboxOfferData>;

  constructor(
    notary: Notary,
    accounts: Pick<Accounts, "has">,
    mailboxes: Pick<Mailboxes, "mailboxOpenedBy">,
    received: ReceivedRequest,
    offer: EncodedObject<MailboxOfferData>,
  ) {
    this.#notary = notary;
    this.#accounts = accounts;
    this.#mailboxes = mailboxes;
    this.#received = received;
    this.#offer = offer;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Response | AcknowledgedMailbox>> {
    const signedRequest = await this.#received.signedObjectHonoredIn(reading, mailboxRequestSchema);
    if (signedRequest instanceof Response) return { output: signedRequest };
    const { signature, object, bundle } = signedRequest;
    if (object.data.offer.link !== this.#offer.link)
      return { output: answer(400, `the request asks for ${object.data.offer.link}, not the offer`) };
    const { identifier } = signature.signedIdentity.identity;
    if (!(await this.#accounts.has(identifier))) return { output: answer(403, `${identifier} has no account here`) };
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
      .signTask(acknowledgementObject, [...mailboxRequestSchema.blobs, ...bundle.blobs()])
      .outcomeAt(reading);
    const { identity: _, ...terms } = this.#offer.data;
    const mailbox = {
      request: signature.link,
      acknowledgement: acknowledgement.link,
      identifier,
      sendId,
      pickupId,
      terms,
    };
    return { output: { mailbox, isOpen: false }, batch };
  }
}
