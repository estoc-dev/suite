import { type DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/task";
import { acknowledgementOfAcceptance } from "./acknowledgements.ts";
import { Refusal } from "./answer.ts";
import type { Notary } from "./notary.ts";
import type { ReceivedRequest } from "./received-request.ts";
import { acknowledgementSchema } from "./schemas.ts";

type AcknowledgedAccount = { readonly identifier: Link<unknown>; readonly acknowledgement: Link<unknown> };

export class AcknowledgeAccountTask implements Task<AcknowledgedAccount> {
  readonly #notary: Notary;
  readonly #receivedRequest: ReceivedRequest;
  readonly #offer: Link<DataObject>;

  constructor(notary: Notary, receivedRequest: ReceivedRequest, offer: Link<DataObject>) {
    this.#notary = notary;
    this.#receivedRequest = receivedRequest;
    this.#offer = offer;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<AcknowledgedAccount>> {
    const acceptance = await this.#receivedRequest.signatureHonoredIn(reading);
    if (acceptance.object !== this.#offer)
      throw new Refusal(400, `the acceptance signs ${acceptance.object}, not the offer`);
    const { identifier } = acceptance.signedIdentity.identity;
    if (identifier === this.#notary.identifier) throw new Refusal(400, "a service opens no account for itself");
    const heldAcknowledgement = await acknowledgementOfAcceptance(acceptance.link, reading);
    if (heldAcknowledgement !== undefined) return { output: { identifier, acknowledgement: heldAcknowledgement } };
    const object = encodeObject(acknowledgementSchema, { acceptance: new LinkValue(acceptance.link), at: reading.at });
    const { output: acknowledgement, batch } = await this.#notary.signTask(object, acceptance.blobs).outcomeAt(reading);
    return { output: { identifier, acknowledgement: acknowledgement.link }, batch };
  }
}
