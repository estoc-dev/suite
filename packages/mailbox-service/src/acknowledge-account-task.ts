import { type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/store";
import { acknowledgementOfAcceptance } from "./acknowledgements.ts";
import { answer } from "./answer.ts";
import type { Notary } from "./notary.ts";
import type { ReceivedRequest } from "./received-request.ts";
import { acknowledgementSchema } from "./schemas.ts";

type AcknowledgedAccount = { readonly identifier: Link<unknown>; readonly acknowledgement: Link<unknown> };

export class AcknowledgeAccountTask implements Task<Response | AcknowledgedAccount> {
  readonly #notary: Notary;
  readonly #received: ReceivedRequest;
  readonly #offer: Link<EncodedObject>;

  constructor(notary: Notary, received: ReceivedRequest, offer: Link<EncodedObject>) {
    this.#notary = notary;
    this.#received = received;
    this.#offer = offer;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Response | AcknowledgedAccount>> {
    const signedRequest = await this.#received.signedRequestHonoredIn(reading);
    if (signedRequest instanceof Response) return { output: signedRequest };
    const { signature: acceptance, bundle } = signedRequest;
    if (acceptance.object !== this.#offer)
      return { output: answer(400, `the acceptance signs ${acceptance.object}, not the offer`) };
    const { identifier } = acceptance.signedIdentity.identity;
    if (identifier === this.#notary.identifier) return { output: answer(400, "a service opens no account for itself") };
    const heldAcknowledgement = await acknowledgementOfAcceptance(acceptance.link, reading);
    if (heldAcknowledgement !== undefined) {
      const renewal = this.#notary.renewSignatureTask(heldAcknowledgement);
      const { output: acknowledgement, batch } = await renewal.outcomeAt(reading);
      return { output: { identifier, acknowledgement }, batch };
    }
    const object = encodeObject(acknowledgementSchema, { acceptance: new LinkValue(acceptance.link), at: reading.at });
    const { output: acknowledgement, batch } = await this.#notary
      .signTask(object, [...bundle.blobs()])
      .outcomeAt(reading);
    return { output: { identifier, acknowledgement: acknowledgement.link }, batch };
  }
}
