import { answerCalls, answerTo, channelClosingOnAbort } from "@estoc/channel";
import type { MailboxData, MailboxKey } from "@estoc/mailbox";
import type { DataObject, Link } from "@estoc/object";
import type { Reading } from "@estoc/task";
import { socketChannelClosingWithoutSigns } from "@estoc/websocket";
import { hex } from "@scure/base";
import { proveMailboxKeyCall, takeCiphertextCall } from "../pickup-calls.ts";
import type { ServiceOrigin } from "../service-origin.ts";
import { openingOf } from "./mailbox-opening.ts";
import { latestServiceOf } from "./service.ts";

export class ServiceMailbox {
  readonly #origin: ServiceOrigin;
  readonly #pickupId: Uint8Array;

  constructor(origin: ServiceOrigin, pickupId: Uint8Array) {
    this.#origin = origin;
    this.#pickupId = pickupId;
  }

  /**
   * - why: the challenge is opened at the origin of the Service, which is the one connected to, so a challenge
   *   that a carrier passes on from another origin does not open.
   * - why: it ends once the channel closes, which the carrier does where `take` failed, so what was not taken
   *   is handed over again on a channel that is opened after.
   */
  async takeCiphertexts(
    key: MailboxKey,
    take: (ciphertext: Uint8Array) => Promise<void>,
    signal: AbortSignal,
  ): Promise<void> {
    const url = this.#origin.urlAt(`/${hex.encode(this.#pickupId)}`);
    const channel = channelClosingOnAbort(socketChannelClosingWithoutSigns(new WebSocket(url)), signal);
    const origin = this.#origin.toString();
    await answerCalls(channel, [
      answerTo(proveMailboxKeyCall, async ({ challenge }) => ({ nonce: await key.openChallenge(challenge, origin) })),
      answerTo(takeCiphertextCall, async ({ ciphertext }) => {
        await take(ciphertext);
        return {};
      }),
    ]);
  }
}

export async function serviceMailboxAt(
  mailbox: Link<DataObject<MailboxData>>,
  reading: Reading,
): Promise<ServiceMailbox | undefined> {
  const opening = await openingOf(mailbox, reading);
  if (opening === undefined) return undefined;
  const service = await latestServiceOf(opening.service, reading);
  if (service === undefined) throw new Error(`the store holds no Service of ${opening.service}`);
  return new ServiceMailbox(service.origin, opening.pickupId);
}
