import { answerCalls, answerTo, channelClosingOnAbort } from "@estoc/channel";
import type { MailboxKey } from "@estoc/mailbox";
import { socketChannelClosingWithoutSigns } from "@estoc/websocket";
import { proveMailboxKeyCall, takeCiphertextCall } from "../pickup-calls.ts";

/**
 * why: the challenge is opened at the origin of `url`, which is the one connected to, so a challenge that a
 * carrier passes on from another origin does not open.
 */
export async function takeCiphertexts(
  url: URL,
  key: MailboxKey,
  take: (ciphertext: Uint8Array) => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  const channel = channelClosingOnAbort(socketChannelClosingWithoutSigns(new WebSocket(url)), signal);
  await answerCalls(channel, [
    answerTo(proveMailboxKeyCall, async ({ data: { challenge } }) => ({
      nonce: await key.openChallenge(challenge, url.origin),
    })),
    answerTo(takeCiphertextCall, async ({ data: { ciphertext } }) => {
      await take(ciphertext);
      return {};
    }),
  ]);
}
